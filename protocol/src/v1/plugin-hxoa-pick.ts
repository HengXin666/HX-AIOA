import { API_V1 } from "./constants";
import { PATH_CTX } from "./ctx";
import { hxoaLabelOf, hxoaSplit, type HxoaRemote, type HxoaState } from "./plugin-hxoa";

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

// 开通工作区 (#1212, POST /ctx/workspaces, 要 provision 权限): name 是新目录与工作区名; near 是它已能用的一个工作区 (名字, HXOA_PROFILE 或逻辑键), 新目录建在它的同级, 同一台机器;
// 只能用一个时可省; repo 是 GitHub 的 owner/name, 给了就按它记逻辑键并放行; project 是项目 id (j:...) 或名字, 给了就并进那个项目的工作区映射; check 只核验不写;
// drop 清掉开通留下的 (#1327): 只收开通自己建的工作区, 目录, 直授, 映射绑定, 连接令牌与预先放行, 别人的不动
export type CtxProvisionReq = { name: string; near?: string; repo?: string; project?: string; check?: boolean; drop?: boolean };
export type CtxProvisionStepId = "workspace" | "grant" | "mapping" | "github" | "login";
export const CTX_PROVISION_STEPS: readonly CtxProvisionStepId[] = ["workspace", "grant", "mapping", "github", "login"];
export const CTX_PROVISION_STEP_LABEL: Record<CtxProvisionStepId, string> = { workspace: "工作区", grant: "直授给你", mapping: "项目映射", github: "GitHub 放行", login: "登录" };
// 每项核验: ok 为真是真配好了 (或这项不用配, skipped), 否则 note 是缺什么, 怎么补
export type CtxProvisionStep = { id: CtxProvisionStepId; ok: boolean; skipped?: boolean; note: string };
// next: 给 Agent 的下一步 (有 repo 时是 clone 命令)
export type CtxProvisioned = { name: string; host?: string; path?: string; key?: string; steps: CtxProvisionStep[]; next?: string };
export const PROVISION_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const PROVISION_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const PROVISION_ARG_MAX = 128;
export const ERR_PROVISION_NAME = "name 只许字母数字与 . _ -, 字母或数字开头, 最多 64 字";
export const ERR_PROVISION_REPO = "repo 写 GitHub 的 owner/name";

// 转授工作区 (#1726, POST /ctx/workspaces/grant, 要 provision 权限): 调度方把自己清单里能用的工作区直授给同一颁发人颁发的另一把已接入令牌, 不等任何人点浮窗;
// to 是那把令牌的 id 或名字 (同颁发人里唯一), add 授, drop 收 (工作区名, HXOA_PROFILE 或逻辑键); 只能授调度方自己清单里有的, 只用颁发人自己的机器, 不能授给自己
export const PATH_CTX_WORKSPACES_GRANT = `${PATH_CTX_WORKSPACES}/grant`;
export type CtxWsGrantReq = { to: string; add: string[]; drop: string[] };
// workspaces: 那把令牌现在直授的全部; 它下一次 hxaioa workspaces 就带这些的登录
export type CtxWsGranted = { to: { id: string; name: string }; added: string[]; dropped: string[]; workspaces: { key: string; name: string }[] };
const WS_GRANT_MAX = 32;

/** 解析转授请求 (边界校验; 服务端与命令行共用)。 */
export function parseCtxWsGrant(raw: unknown): CtxWsGrantReq | string {
  if (!isObj(raw)) return "需要 { to, add?, drop? }";
  const to = typeof raw.to === "string" ? raw.to.trim() : "";
  if (!to || to.length > PROVISION_ARG_MAX) return `to 是令牌 id 或名字, 最多 ${PROVISION_ARG_MAX} 字`;
  const names = (k: "add" | "drop"): string[] | string => {
    const v = raw[k];
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > WS_GRANT_MAX || !v.every((x) => typeof x === "string" && x.trim().length > 0 && x.length <= 300)) return `${k} 是工作区名列表, 最多 ${WS_GRANT_MAX} 个`;
    return [...new Set((v as string[]).map((x) => x.trim()))];
  };
  const got = { add: names("add"), drop: names("drop") };
  if (typeof got.add === "string") return got.add;
  if (typeof got.drop === "string") return got.drop;
  if (!got.add.length && !got.drop.length) return "add 与 drop 至少给一个";
  return { to, add: got.add, drop: got.drop };
}

/** 解析开通请求 (边界校验; 服务端与命令行共用)。 */
export function parseCtxProvision(raw: unknown): CtxProvisionReq | string {
  if (!isObj(raw)) return "需要 { name, near?, repo?, project?, check?, drop? }";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!PROVISION_NAME_RE.test(name)) return ERR_PROVISION_NAME;
  const out: CtxProvisionReq = { name };
  for (const k of ["near", "project"] as const) {
    if (raw[k] === undefined || raw[k] === "") continue;
    if (typeof raw[k] !== "string" || (raw[k] as string).length > PROVISION_ARG_MAX) return `${k} 是字符串, 最多 ${PROVISION_ARG_MAX} 字`;
    out[k] = (raw[k] as string).trim();
  }
  if (raw.repo !== undefined && raw.repo !== "") {
    const repo = typeof raw.repo === "string" ? raw.repo.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\.git$/i, "") : "";
    if (!PROVISION_REPO_RE.test(repo)) return ERR_PROVISION_REPO;
    out.repo = repo;
  }
  if (raw.check !== undefined) {
    if (typeof raw.check !== "boolean") return "check 是布尔值";
    if (raw.check) out.check = true;
  }
  if (raw.drop !== undefined) {
    if (typeof raw.drop !== "boolean") return "drop 是布尔值";
    if (raw.drop) out.drop = true;
  }
  if (out.check && out.drop) return "check 与 drop 只能选一个";
  return out;
}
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

// 按 Agent 单独授权 (#749 切片 2): 主人在云 Agent 对话页给这个网关账号接入的外接令牌直接勾选逻辑工作区 (远端键), 与映射解析出的取并集; 取消勾选即收回各机器上的连接令牌
export const PATH_HXOA_AGENT_WS = `${API_V1}/hxoa/agent-ws/{gateway}/{account}`;
export const hxoaAgentWsPath = (gateway: string, account: string): string => PATH_HXOA_AGENT_WS.replace("{gateway}", encodeURIComponent(gateway)).replace("{account}", encodeURIComponent(account));
// 按一把外接令牌补授 (#1692): 已接入的 Agent (含调度方桥接进来, 没接网关账号的) 由颁发人在群资料的 Agent 管理弹层勾选, 读写同上一条
export const PATH_HXOA_GRANT_WS = `${API_V1}/hxoa/grant-ws/{id}`;
export const hxoaGrantWsPath = (id: string): string => PATH_HXOA_GRANT_WS.replace("{id}", encodeURIComponent(id));
export const HXOA_AGENT_WS_MAX = 32;
const KEY_MAX = 300;
// 直授的一项: 远端键 + 勾选时挑中那台的快照 (那台离线时补一个离线候选, 起 HXOA_PROFILE 名)
export type HxoaGrantWs = { key: string; conn: string; ws: string; name: string; host: string; path: string };
// 浮窗的一项: 账号全部机器上的工作区按远端合并; on = 直授了, mapped = 经映射已经能用 (开关锁住, 改映射去设置)
export type HxoaAgentWsItem = { key: string; name: string; remote?: string; pick: WsCandidate; candidates: WsCandidate[]; on: boolean; mapped: boolean };
// grants: 接到这个账号上的自己颁发的外接令牌, 空时浮窗提示先接入; order: 全局机器顺序与这次读到没有; guide: 放进输入框的引导 (提示词 agent-workspaces-guide)
export type HxoaAgentWsRead = { grants: { id: string; name: string }[]; order: { id: string; name: string; online: boolean }[]; workspaces: HxoaAgentWsItem[]; guide: string };
export type HxoaAgentWsPut = { keys: string[] };

/** PUT 按 Agent 授权的请求体: {keys: 远端键列表}, 去重; 空列表 = 全部收回。 */
export function parseHxoaAgentWsPut(raw: unknown): HxoaAgentWsPut | string {
  if (!isObj(raw) || !Array.isArray(raw.keys)) return "需要 { keys: 远端键列表 }";
  if (raw.keys.length > HXOA_AGENT_WS_MAX || !raw.keys.every((k) => typeof k === "string" && k.length > 0 && k.length <= KEY_MAX)) return `keys 是远端键列表, 最多 ${HXOA_AGENT_WS_MAX} 个`;
  return { keys: [...new Set(raw.keys as string[])] };
}

/** 机器顺序写成一行, 这次没读到的标离线: 本机 > VPS 离线。 */
export const hxoaOrderLine = (order: readonly { name: string; online: boolean }[]): string => order.map((m) => (m.online ? m.name : `${m.name} 离线`)).join(HXOA_GRANT_TEXT.orderJoin);

/** 一项的候选写成一行: 本机 · 在线, VPS · 离线 (按机器顺序)。 */
export const hxoaCandLine = (cands: readonly WsCandidate[]): string => cands.map((c) => `${c.host} · ${c.online ? "在线" : "离线"}`).join(", ");

// 浮窗文案 (两端同, 安卓 HxoaGrantText 照抄)
export const HXOA_GRANT_TEXT = {
  button: "工作区",
  title: (agent: string) => `给 ${agent} 授权工作区`,
  sectionTitle: "代码位置",
  sectionSub: "给这个 Agent 补授你机器上的工作区, 不用重新接入; 它下一次 hxaioa workspaces 就能连上",
  noGrantTitle: "这个账号还没有接入",
  noGrant: "先在群里点 + → 接入 Agent, 选这个账号接入一次, 再回来勾工作区。",
  empty: "在线的机器上没有工作区",
  mapped: "经映射",
  pick: (host: string, online: boolean) => (online ? `连 ${host}` : `${host} 离线`),
  switchLabel: (name: string) => `授权 ${name}`,
  granted: (name: string) => `已授权 ${name}`,
  revoked: (name: string) => `已收回 ${name}`,
  orderTitle: "机器顺序",
  orderJoin: " > ",
  orderSub: "同一仓库在几台上时连在线里最靠前的; 在 hxoa 页调整",
  guideTitle: "发给 Agent 的引导",
  put: "放进输入框",
  loadFail: "读不到工作区授权",
  loadFix: "确认各台机器的 hxoad 在运行, 再点重试",
} as const;

// 占位映射 (hxoa#87): 别的在线机器上有、这台没有的工作区在这台出一行占位, 点开 "同步到这台" 才懒建 (blobless + sparse clone, 文件内容用到才取)
// 只给有 git 远端的项目工作区出 (没远端就没法在别处同步); 主人标了禁止映射的逻辑键一律不出
export type HxoaPlaceholder = { key: string; name: string; dir: string; remote: string; from: string; workers: boolean };
export const HXOA_PLACEHOLDER_TEXT = {
  title: "占位 · 别的机器有, 这台还没同步",
  summary: (n: number) => `${n} 个, 点开才同步`,
  badge: "占位",
  value: "未同步",
  sync: "同步到这台",
  nomap: "禁止映射",
  allow: "允许映射",
  nomapBadge: "禁止映射",
  note: "只拉提交与目录树, 检出根目录文件; 用到的目录再 git sparse-checkout add <目录>, 文件内容按需取。",
};
// 能交给 shell 的远端地址: https / ssh / scp 式, 不带空白与 shell 元字符
const SAFE_REMOTE = /^(?:https?:\/\/|ssh:\/\/|git@)[^\s'"`$\\;|&<>(){}]+$/;

/** 懒建命令: 在空目录里 blobless + sparse clone; 地址不安全时 null。 */
export function hxoaLazyClone(remote: string): string | null {
  return SAFE_REMOTE.test(remote) ? `git clone --filter=blob:none --sparse -- '${remote}' .` : null;
}

/** 把 origin 指向这个远端 (没有就加); 地址先过 SAFE_REMOTE。 */
export function hxoaSetOrigin(remote: string): string {
  return `{ git remote set-url origin '${remote}' 2>/dev/null || git remote add origin '${remote}'; }`;
}

/**
 * 重跑开通换了仓库 (#1212): 把已有工作区的 origin 指向新仓库, 先打出原来的 origin (调用方据此换掉旧键的绑定)。
 * guard: 不是开通记下的工作区时只改提交不超过 1 个的 (开通 init 的空仓库), 真项目不动, 退出码 3。地址不安全时 null。
 */
export function hxoaRepointOrigin(remote: string, guard: boolean): string | null {
  if (!SAFE_REMOTE.test(remote)) return null;
  const check = guard ? `n=$(git rev-list --count HEAD 2>/dev/null || echo 0); [ "$n" -le 1 ] || { echo "它有 $n 个提交, 不是开通建的空仓库, 不改 origin" >&2; exit 3; }; ` : "";
  return `old=$(git remote get-url origin 2>/dev/null); ${check}${hxoaSetOrigin(remote)} && echo "$old"`;
}

/** 开通工作区 (#1212) 的建库命令: 有远端先整库 clone, 拿到提交就用它; 远端不在或是空库就 git init, 挂上 origin, 补一个空的初始提交 (workers 要有 HEAD 才能开工作树)。 */
export function hxoaInitRepo(remote: string | undefined): string | null {
  if (remote && !SAFE_REMOTE.test(remote)) return null;
  const head = "git rev-parse -q --verify HEAD >/dev/null";
  const clone = remote ? `GIT_TERMINAL_PROMPT=0 git clone -q -- '${remote}' . 2>/dev/null && ${head} || ` : "";
  // 认领的旧目录可能挂着别的仓库 (#1212 线上: e2e-prov-y 的 origin 是 e2e-prov-x), origin 一律改成这次要的
  const origin = remote ? `${hxoaSetOrigin(remote)} && ` : "";
  return `${clone}{ { [ -d .git ] || git init -q -b main; } && ${origin}{ ${head} || git -c user.name=hxoa -c user.email=hxoa@localhost commit -q --allow-empty -m init; }; }`;
}

const baseName = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? "";

/** 每台在线机器的占位, 按接入 id 分; 同一逻辑键取机器顺序 (machines 的先后) 最靠前的那台作来源。 */
export function hxoaPlaceholders(machines: readonly { id: string; name: string; state: HxoaState | null }[], nomap: ReadonlySet<string>): Map<string, HxoaPlaceholder[]> {
  const src = new Map<string, HxoaPlaceholder>();
  for (const m of machines) {
    for (const w of m.state ? hxoaSplit(m.state.workspaces).projects.filter((x) => !x.temp) : []) {
      const r = hxoaPrimaryRemote(w.remotes ?? []);
      const key = hxoaWsKey(m.id, w);
      if (!r || key.startsWith(HXOA_LOCAL_KEY_PREFIX) || nomap.has(key) || src.has(key) || !hxoaLazyClone(r.url)) continue;
      src.set(key, { key, name: w.name || baseName(w.path), dir: baseName(w.path) || key.split("/").pop()!, remote: r.url, from: m.name, workers: w.workers });
    }
  }
  const out = new Map<string, HxoaPlaceholder[]>();
  for (const m of machines) {
    if (!m.state) continue;
    const here = new Set(m.state.workspaces.map((w) => hxoaWsKey(m.id, w)));
    out.set(m.id, [...src.values()].filter((p) => !here.has(p.key)));
  }
  return out;
}
