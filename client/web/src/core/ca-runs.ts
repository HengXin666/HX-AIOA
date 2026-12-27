import { PATH_CLOUD_AGENT_RUNS, runsExpire, runsOnEvent, runsSent, runsSettle, runsToRegister, type CloudAgentStreamEvent, type CloudRun, type CloudRunStatus } from "@hx-aioa/protocol";
import { accessToken, authChanged, currentUser, fill } from "./auth";

// 主人写直连后的 "进行中" (#1737 v2 P3, 规则在协议 cloud-agent-runs.ts): 直连发送不经 CF 登记, 这里按接入本机记一份 (localStorage, 刷新不丢),
// 直连事件流里 Agent 的整条消息或逐字最后一帧落定那个账号 / 会话的发送, 停止记被中断, 30 分钟没落定记超时;
// 页面隐藏时把还在跑的用 keepalive 交服务端登记一次 (POST .../runs), 后台提醒照旧由网关回调发
const KEY = "ca.runs.";
const keyOf = (gateway: string) => `${KEY}${currentUser()?.id ?? ""}.${gateway}`;
const subs = new Set<(gateway: string) => void>();
const sent = new Map<string, Set<string>>(); // 本页已交服务端登记过的 messageId, 不重复交

function read(gateway: string): CloudRun[] {
  try {
    const v = JSON.parse(localStorage.getItem(keyOf(gateway)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as CloudRun[]).filter((r) => r && typeof r.messageId === "string") : [];
  } catch {
    return [];
  }
}

function write(gateway: string, next: CloudRun[], was: CloudRun[]): void {
  if (next === was) return;
  try {
    localStorage.setItem(keyOf(gateway), JSON.stringify(next));
  } catch {
    // 存不下就只在这一页
  }
  for (const f of subs) f(gateway);
}

const edit = (gateway: string, f: (l: CloudRun[]) => CloudRun[]) => {
  const was = read(gateway);
  write(gateway, f(was), was);
};

/** 本机记的这条接入的发送 (过了 30 分钟还在跑的先记成超时)。 */
export function caLocalRuns(gateway: string, now = Date.now()): CloudRun[] {
  const was = read(gateway);
  const next = runsExpire(was, now);
  write(gateway, next, was);
  return next;
}

/** 直连发送成功 (拿到 messageId) 时记一条进行中。 */
export const caRunSent = (gateway: string, run: Omit<CloudRun, "status">) => edit(gateway, (l) => runsSent(l, run));
/** 停止: 这个会话还在跑的记成被中断。 */
export const caRunStopped = (gateway: string, accountId: string, projectId: string, status: CloudRunStatus = "interrupted") => edit(gateway, (l) => runsSettle(l, accountId, projectId, status, Date.now()));
/** 事件流的一帧 (accountOf 按 agentId 找账号)。 */
export const caRunEvent = (gateway: string, e: CloudAgentStreamEvent, accountOf: (agentId: string) => string | undefined) => edit(gateway, (l) => runsOnEvent(l, e, accountOf, Date.now()));
/** 本机记的变了 (发送, 落定, 停止) 时通知。 */
export function onLocalRuns(f: (gateway: string) => void): () => void {
  subs.add(f);
  return () => void subs.delete(f);
}

/** 把还在跑的交服务端登记 (页面隐藏 / 关闭时): keepalive 让请求在页面关掉后也发完; 没在跑的不发请求。 */
export async function caRunsHandOff(gateway: string): Promise<void> {
  const done = sent.get(gateway) ?? new Set<string>();
  const runs = runsToRegister(caLocalRuns(gateway)).filter((r) => !done.has(r.messageId));
  if (!runs.length) return;
  const token = await accessToken();
  if (!token) return;
  for (const r of runs) done.add(r.messageId);
  sent.set(gateway, done);
  await fetch(fill(PATH_CLOUD_AGENT_RUNS, gateway), { method: "POST", keepalive: true, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ runs }) }).catch(() => {
    for (const r of runs) done.delete(r.messageId);
  });
}

authChanged.on((u) => {
  if (u) return;
  sent.clear();
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(KEY)) localStorage.removeItem(k);
  } catch {
    // 同上
  }
});
