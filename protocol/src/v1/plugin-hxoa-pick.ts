import { API_V1 } from "./constants";
import { PATH_CTX } from "./ctx";
import { hxoaLabelOf, type HxoaRemote } from "./plugin-hxoa";

// 逻辑工作区 (#749): 同一个仓库在几台 hxoad 上各有一个工作区, 按 git 远端地址认成一个; 账号一份全局机器顺序 (不许单个工作区覆盖), 在线的里取最靠前的
export const PATH_HXOA_ORDER = `${API_V1}/hxoa/order`;
export const PATH_CTX_WORKSPACES = `${PATH_CTX}/workspaces`;
// ?prompt=<HXOA_PROFILE 名>: 只给这一项带上那台 hxoad 生成的连接提示词
export const CTX_WS_PROMPT_Q = "prompt";
export const HXOA_ORIGIN_REMOTE = "origin";
// 没有远端的工作区自成一组, 键带接入与工作区 id, 不跨机器合并
export const HXOA_LOCAL_KEY_PREFIX = "local:";

// conns: hxoa 接入 id, 前面的优先; 没列进去的接入按添加先后排在后面
export type HxoaOrder = { conns: string[] };
// GET 机器顺序: conns 是生效的顺序 (含没设过的接入), machines 是这些接入的名字
export type HxoaOrderRead = HxoaOrder & { machines: { id: string; name: string }[] };
// 一台机器上的候选: host 是接入名 (如 本机 / VPS), online 是这次读到了那台 hxoad 的状态
export type WsCandidate = { conn: string; host: string; ws: string; name: string; path: string; online: boolean };
// 给 Agent 的一项: pick 是现在该连的那台; login 只在这把外接令牌有工作区权限时给; prompt 只在 ?prompt= 点名时给
export type AgentWsItem = {
  key: string;
  name: string;
  profile: string;
  remote?: string;
  note?: string;
  pick: WsCandidate;
  candidates: WsCandidate[];
  base?: string;
  login?: string;
  prompt?: string;
};
// order 是生效的机器顺序 (接入名); granted 为假: 接入时没选同时接入工作区, 只列不给登录
export type AgentWsList = { workspaces: AgentWsItem[]; order: string[]; granted: boolean };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const ID_RE = /^[0-9a-f]{1,32}$/;
const REMOTES_MAX = 16;
const URL_MAX = 512;

/** 远端地址去掉 URL 写法里的 userinfo (https://user:token@...) 与查询串, 凭据不出 hxoad; scp 写法的用户名 (git@) 不是凭据, 原样留。 */
export const hxoaSafeRemote = (url: string): string => url.trim().replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, "$1").replace(/[?#].*$/, "");

/** hxoad 的 remotes 容错读: 字符串列表, {name, url} 列表, 或 {名: 地址} 对象都认; 缺省或认不出为空; 地址去掉凭据。 */
export function parseHxoaRemotes(raw: unknown): HxoaRemote[] {
  const ok = (name: unknown, url: unknown): HxoaRemote | null => (typeof url === "string" && url.trim() && url.length <= URL_MAX ? { name: typeof name === "string" ? name : "", url: hxoaSafeRemote(url) } : null);
  const list = Array.isArray(raw) ? raw.map((r, i) => (typeof r === "string" ? ok(i === 0 ? HXOA_ORIGIN_REMOTE : "", r) : isObj(r) ? ok(r.name, r.url ?? r.fetch) : null)) : isObj(raw) ? Object.entries(raw).map(([k, v]) => ok(k, isObj(v) ? (v.url ?? v.fetch) : v)) : [];
  return list.filter((r): r is HxoaRemote => r !== null).slice(0, REMOTES_MAX);
}

/** toState 用: 有远端才带 remotes 字段。 */
export function hxoaRemotesOf(raw: unknown): { remotes?: HxoaRemote[] } {
  const remotes = parseHxoaRemotes(raw);
  return remotes.length ? { remotes } : {};
}

/** 远端地址归一成键: 去协议, 账号, 端口与 .git, 统一小写; git@host:a/b, host:a/b, ssh://, https:// 写法同键。认不出为 null。 */
export function hxoaRemoteKey(url: string): string | null {
  let s = url.trim();
  // scp 写法: 用户名可省; 主机至少两个字, 免得把 C:\repo 这种盘符路径认成远端
  const scp = /^(?:[^/@\s]+@)?([^:/\s\\]{2,}):(?![\\/])(.+)$/.exec(s);
  if (scp) s = `${scp[1]}/${scp[2]}`;
  else {
    const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(s);
    if (!m) return null;
    s = `${m[1]}/${m[2]}`;
  }
  const key = s
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
  return key.split("/").filter(Boolean).length >= 2 ? key : null;
}

/** 认同一工作区用的远端: origin, 没有就第一个。 */
export const hxoaPrimaryRemote = (remotes: readonly HxoaRemote[]): HxoaRemote | undefined => remotes.find((r) => r.name === HXOA_ORIGIN_REMOTE) ?? remotes[0];

/** 工作区的逻辑键: 主远端归一; 没有远端或认不出时是 local:<接入>/<工作区>。 */
export function hxoaWsKey(conn: string, w: { id: string; remotes?: readonly HxoaRemote[] }): string {
  const r = hxoaPrimaryRemote(w.remotes ?? []);
  return (r && hxoaRemoteKey(r.url)) ?? `${HXOA_LOCAL_KEY_PREFIX}${conn}/${w.id}`;
}

/** 生效的机器顺序: 设过的在前 (只留还在的接入, 去重), 其余按 conns 原来的先后 (接入添加先后)。 */
export function hxoaRank(order: readonly string[], conns: readonly string[]): string[] {
  const have = new Set(conns);
  const head = [...new Set(order)].filter((c) => have.has(c));
  return [...head, ...conns.filter((c) => !head.includes(c))];
}

/** 选机: 在线的候选里取机器顺序最靠前的, 同一台上先取 bound (主人绑定的那个工作区); 都不在线取最靠前的 (标着离线)。candidates 按顺序排好返回。 */
export function hxoaPick(cands: readonly WsCandidate[], rank: readonly string[], bound: (c: WsCandidate) => boolean = () => false): { pick: WsCandidate; candidates: WsCandidate[] } | null {
  const at = (c: WsCandidate) => (rank.includes(c.conn) ? rank.indexOf(c.conn) : rank.length);
  const sorted = [...cands].sort((a, b) => at(a) - at(b) || Number(bound(b)) - Number(bound(a)));
  const pick = sorted.find((c) => c.online) ?? sorted[0];
  return pick ? { pick, candidates: sorted } : null;
}

/** 每个逻辑工作区一个 HXOA_PROFILE: 有远端用仓库名 (换机器也不变), 否则用工作区名; 重名加序号。 */
export function hxoaProfiles(items: readonly { key: string; name: string }[]): string[] {
  const seen = new Set<string>();
  return items.map((it, i) => {
    const base = it.key.startsWith(HXOA_LOCAL_KEY_PREFIX) ? hxoaLabelOf(it.name, `ws${i + 1}`) : hxoaLabelOf(it.key.split("/").pop() ?? "", `ws${i + 1}`);
    let p = base;
    for (let n = 2; seen.has(p); n++) p = `${base}-${n}`;
    seen.add(p);
    return p;
  });
}

/** 映射绑定各自的 HXOA_PROFILE, 和 hxoaProfiles 同一规则 (接入说明与 hxaioa workspaces 一致): 同一逻辑键的绑定共用一个, 名字取这个键的第一个绑定。 */
export function hxoaBindProfiles(binds: readonly { conn: string; ws: string; key?: string; name?: string }[]): string[] {
  const keys = binds.map((b) => b.key ?? hxoaWsKey(b.conn, { id: b.ws }));
  const uniq = [...new Set(keys)];
  const profiles = hxoaProfiles(uniq.map((key) => ({ key, name: binds[keys.indexOf(key)]!.name ?? binds[keys.indexOf(key)]!.ws })));
  return keys.map((k) => profiles[uniq.indexOf(k)]!);
}

/** PUT 机器顺序的请求体: {conns: 接入 id 列表}, 去重。 */
export function parseHxoaOrder(raw: unknown): HxoaOrder | string {
  if (!isObj(raw) || !Array.isArray(raw.conns)) return "需要 { conns: 接入 id 列表 }";
  if (raw.conns.length > 64 || !raw.conns.every((c) => typeof c === "string" && ID_RE.test(c))) return "conns 是接入 id 列表";
  return { conns: [...new Set(raw.conns as string[])] };
}
