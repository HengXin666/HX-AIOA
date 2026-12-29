import { AG_SCOPE, PATH_PROBE, PATH_PROBE_AUTO, PATH_PROBE_SCOPE, PATH_PROBE_UPDATE, PATH_PROBES, PATH_SHELL_TICKET, type KeyRequest, type ProbeScopeResponse, type ProbeUpdateFrame, type Scope } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, DELETE, POST } from "./constants";
import { type Attachment, attOf, sendFrame } from "./sockets";
import { OWNER, type ReqCtx, type Route, route } from "./core";
import { hostForget } from "./host-alerts";
import { fail, json, readJson } from "./http";

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const AGENT_UA = "hx-aioa-agent/1";
const INSTALL_PATH = "/install.sh";
const INSTALL_PS_PATH = "/install.ps1";
const FAIL_LIMIT = 5;
const LOCK_MS = 5 * 60_000;
const ERR_NAME = "名字只能用小写字母, 数字和 -, 最长 32 位";
const ERR_OWNER = "只有主账号能打开终端";
const ERR_PASSWORD = "密码不对";
const ERR_LOCKED = "密码错误次数过多, 5 分钟后再试";
const ERR_SCOPE_OWNER = "只有主账号能修改主机权限";
const ERR_SCOPE_ADD = `add 只能是 ["${AG_SCOPE}"]`;
const ERR_NO_PROBE = "没有这台主机的 key";
const ERR_HOST_OWNER = "只有主账号能管理主机";
const ERR_NO_HOST = "没有这台主机";
const ERR_OFFLINE = "主机不在线, 上线后再更新";
const ERR_AUTO_BODY = "需要 {on: true | false}";
const CLOSE_REMOVED = 4011;
const REMOVED_REASON = "host removed";
const PROBE_SCOPE: Scope = "probe";
// 目前只允许事后补开 Agent GUI; 终端 (probe:shell) 仍需重新添加主机
const ADDABLE: readonly Scope[] = [AG_SCOPE];

// 密码失败计数只放内存: DO 被回收即清零, 不写库
const failures = { n: 0, until: 0 };

type Body = Record<string, unknown> | undefined;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

// 添加主机: 建一把只给这台机器用的 key (主体绑定名字), 返回一行安装命令; key 只出现这一次
async function createProbe(c: ReqCtx): Promise<Response> {
  const b = (await readJson(c.req)) as Body;
  const name = str(b?.name).toLowerCase();
  if (!NAME_RE.test(name)) return fail(400, ERR_NAME);
  const shell = b?.shell === true;
  const agent = b?.agent === true;
  const scopes: Scope[] = ["probe", ...(shell ? (["probe:shell"] as const) : []), ...(agent ? (["probe:agent"] as const) : [])];
  const req: KeyRequest = { name: `探针 ${name}`, scopes, subject: name };
  const { info, key } = await c.core.registry.createKey(req);
  const origin = c.url.origin;
  const flags = [`--server ${origin}`, `--key ${key}`, `--name ${name}`, ...(shell ? ["--shell"] : []), ...(agent ? ["--agent"] : [])].join(" ");
  const command = `curl -fsSL -A ${AGENT_UA} ${origin}${INSTALL_PATH} | sh -s -- ${flags}`;
  // Windows (#126 跨平台): PowerShell 下载 install.ps1 按 UTF-8 解码后带参数运行, 参数与 install.sh 一一对应
  const psFlags = [`-Server ${origin}`, `-Key ${key}`, `-Name ${name}`, ...(shell ? ["-Shell"] : []), ...(agent ? ["-Agent"] : [])].join(" ");
  const windows = `$w = New-Object Net.WebClient; $w.Headers['User-Agent'] = '${AGENT_UA}'; $w.Encoding = [Text.Encoding]::UTF8; & ([scriptblock]::Create($w.DownloadString('${origin}${INSTALL_PS_PATH}'))) ${psFlags}`;
  return json({ id: info.id, subject: name, shell, agent, key, command, windows });
}

/** 主账号复核密码: 终端票据与 Agent GUI 配对共用一个失败计数 (5 次错锁 5 分钟); 通过返回 null。 */
export async function ownerPassword(c: ReqCtx, password: unknown, errOwner = ERR_OWNER): Promise<Response | null> {
  const who = c.who;
  if (!who.owner || who.user?.role !== "owner") return fail(403, errOwner, CODE_FORBIDDEN);
  const now = Date.now();
  if (failures.until > now) return fail(429, ERR_LOCKED);
  if (!(await c.core.checkPassword(who.user.id, typeof password === "string" ? password : ""))) {
    failures.n += 1;
    if (failures.n >= FAIL_LIMIT) failures.until = now + LOCK_MS;
    return fail(403, ERR_PASSWORD, CODE_FORBIDDEN);
  }
  failures.n = 0;
  return null;
}

/** 测试用: 清掉密码失败计数。 */
export function resetPasswordFailures(): void {
  failures.n = 0;
  failures.until = 0;
}

// 终端票据: 每次打开终端都要 owner 重新输入密码, 换一张 60 秒的一次性票据
async function shellTicket(c: ReqCtx): Promise<Response> {
  const b = (await readJson(c.req)) as Body;
  const subject = str(b?.subject);
  if (!subject && c.who.owner && c.who.user?.role === "owner") return fail(400, "需要 subject");
  const denied = await ownerPassword(c, b?.password);
  if (denied) return denied;
  if (!c.core.terms.probeFor(subject)) return fail(409, "主机不在线或没有开启终端");
  return json(await c.core.terms.ticket(subject));
}

// 补 scope (Agent GUI "开启"): scope 存在服务端 key 记录里, key 本身不变, 原安装命令继续可用;
// 改完断开用这把 key 连着的探针, 它重连时带上新 scope, host info 里的 agent.denied 随之消失
async function probeScope(c: ReqCtx): Promise<Response> {
  const who = c.who;
  if (!who.owner || who.user?.role !== "owner") return fail(403, ERR_SCOPE_OWNER, CODE_FORBIDDEN);
  const b = (await readJson(c.req)) as Body;
  const add = b?.add;
  if (!Array.isArray(add) || !add.length || !add.every((s) => (ADDABLE as readonly unknown[]).includes(s))) return fail(400, ERR_SCOPE_ADD);
  const id = decodeURIComponent(c.params[0] ?? "");
  const keys = c.core.registry.keys().filter((k) => k.scopes.includes(PROBE_SCOPE) && (k.id === id || k.subject === id));
  if (!keys.length) return fail(404, ERR_NO_PROBE);
  const changed: string[] = [];
  for (const k of keys) {
    const missing = (add as Scope[]).filter((s) => !k.scopes.includes(s));
    if (!missing.length) continue;
    c.core.registry.saveKey({ ...k, scopes: [...k.scopes, ...missing] });
    changed.push(k.id);
  }
  if (changed.length) c.core.agentGui.rescope(changed);
  const out: ProbeScopeResponse = { ok: true };
  return json(out);
}

const isOwner = (c: ReqCtx) => c.who.owner && c.who.user?.role === "owner";
const subjectOf = (c: ReqCtx) => decodeURIComponent(c.params[0] ?? "");
// 连着的、提供这个主体的探针
const probesOf = (c: ReqCtx, subject: string) => c.core.metrics.probesFor(subject);

// 删除主机 (#184): 吊销绑定这个主体的探针 key (它就再也连不上), 断开在线的探针, 清掉离线卡片与最新指标
async function deleteProbe(c: ReqCtx): Promise<Response> {
  if (!isOwner(c)) return fail(403, ERR_HOST_OWNER, CODE_FORBIDDEN);
  const subject = subjectOf(c);
  const keys = c.core.registry.keys().filter((k) => k.scopes.includes(PROBE_SCOPE) && k.subject === subject);
  const sockets = probesOf(c, subject);
  const known = c.core.metrics.hostsFrame().hosts.some((h) => h.subject === subject);
  if (!keys.length && !sockets.length && !known) return fail(404, ERR_NO_HOST);
  for (const k of keys) c.core.registry.deleteKey(k.id);
  for (const ws of sockets) {
    // 先摘掉 host, 断开时就不会再写一行离线卡片
    ws.serializeAttachment({ ...attOf(ws), host: undefined, offer: [] } satisfies Attachment);
    try {
      ws.close(CLOSE_REMOVED, REMOVED_REASON);
    } catch {}
  }
  c.core.metrics.forget(subject);
  await hostForget(c.core, subject);
  c.core.metrics.rebalance();
  c.core.metrics.broadcastHosts();
  return json({ ok: true, keys: keys.length });
}

// 远程更新 (#184): 给在线探针发 probe_update; 旧探针不认这条, Web 端对没有 pv 的主机给重装命令
async function updateProbe(c: ReqCtx): Promise<Response> {
  if (!isOwner(c)) return fail(403, ERR_HOST_OWNER, CODE_FORBIDDEN);
  const sockets = probesOf(c, subjectOf(c));
  if (!sockets.length) return fail(409, ERR_OFFLINE);
  const frame: ProbeUpdateFrame = { t: "probe_update" };
  for (const ws of sockets) sendFrame(ws, frame);
  return json({ ok: true });
}

// 自动更新开关: 离线主机也能设 (上线时生效); 刚打开且在线又落后的, 当场发一次更新
async function autoProbe(c: ReqCtx): Promise<Response> {
  if (!isOwner(c)) return fail(403, ERR_HOST_OWNER, CODE_FORBIDDEN);
  const subject = subjectOf(c);
  const body = (await readJson(c.req)) as { on?: unknown } | undefined;
  if (typeof body?.on !== "boolean") return fail(400, ERR_AUTO_BODY);
  const sockets = probesOf(c, subject);
  if (!sockets.length && !c.core.metrics.hostsFrame().hosts.some((h) => h.subject === subject)) return fail(404, ERR_NO_HOST);
  c.core.metrics.auto.set(subject, body.on);
  let sent = 0;
  if (body.on) for (const ws of sockets) if (c.core.metrics.auto.kick(ws, subject, attOf(ws).host?.info.pv)) sent++;
  c.core.metrics.broadcastHosts();
  return json({ ok: true, auto: body.on, sent });
}

export const PROBE_ROUTES: Route[] = [route(DELETE, PATH_PROBE, OWNER, deleteProbe), route(POST, PATH_PROBE_UPDATE, OWNER, updateProbe), route(POST, PATH_PROBE_AUTO, OWNER, autoProbe), route(POST, PATH_PROBES, OWNER, createProbe), route(POST, PATH_SHELL_TICKET, OWNER, shellTicket), route(POST, PATH_PROBE_SCOPE, OWNER, probeScope)];
