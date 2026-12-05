import { PATH_SENDERS, type SenderMeta } from "@hx-aioa/protocol";

// 截图用的发送者登记 (#416): 两个系统发送者 (一个改过名) 与群 Agent 构建机器人; PATCH 改名 / 换头像就地生效
const NOW = Date.now();
const MIN = 60_000;
const senders: SenderMeta[] = [
  { sid: "system", name: "系统", first: NOW - 30 * 86_400_000, last: NOW - 12 * MIN, updated: NOW },
  { sid: "system:cron", name: "定时任务", alias: "闹钟", first: NOW - 9 * 86_400_000, last: NOW - 3 * 60 * MIN, updated: NOW },
  { sid: "agent:k1", name: "构建机器人", agent: true, first: NOW - 3 * 86_400_000, last: NOW - 5 * MIN, updated: NOW },
];

export function sendersRoute(path: string, init?: RequestInit): unknown {
  if (path === PATH_SENDERS) return { senders };
  if (!path.startsWith(`${PATH_SENDERS}/`)) return undefined;
  const sid = decodeURIComponent(path.slice(PATH_SENDERS.length + 1));
  const s = senders.find((x) => x.sid === sid);
  if (!s) return Response.json({ error: "没有这个系统发送者或 Agent" }, { status: 404 });
  const p = JSON.parse(String(init?.body ?? "{}")) as { alias?: string | null; avatar?: string | null };
  if ("alias" in p) {
    if (s.agent) s.name = p.alias ?? s.name;
    else if (p.alias) s.alias = p.alias;
    else delete s.alias;
  }
  if ("avatar" in p) {
    if (p.avatar) s.avatar = p.avatar;
    else delete s.avatar;
  }
  return { sender: s };
}
