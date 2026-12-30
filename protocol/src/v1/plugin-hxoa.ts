import { API_V1 } from "./constants";

// hxoa 管理 (无 Agent 的内置插件 hengxin666.hxoa, #104): 用 hxoa 的管理令牌 (hxadm_) 远程管理一台或多台 hxoa 服务端,
// 相当于把 hxoa 面板搬进 App: 工作区增删改, 选目录 / 新建文件夹, 关联 home 库, 连接令牌, 一键复制连接提示。
// 管理令牌只存在服务端 (加密), 客户端只拿到名字和地址; 每个账号自己启用, 只看得到和管自己的接入 (#200), Agent 的 key 不能用。需要 hxoa 2.4.1+。
export const HXOA_PLUGIN = "hengxin666.hxoa";
// 管理界面与它挂的 app.page (#216), 两端经插槽打开, 不再手写
export const HXOA_VIEW = "hengxin666.hxoa.manage";
export const HXOA_PAGE_MOUNT = "hengxin666.hxoa.page";
export const HXOA_MAX_CONNS = 20;
export const HXOA_ADMIN_PREFIX = "hxadm_";
// 接入种类: admin 是管理令牌; agent 是 #97 旧版存的工作区令牌, 只能删除重接
export const HXOA_KIND_ADMIN = "admin";
export const HXOA_KIND_AGENT = "agent";
// 关联 home 库 (工作区的 home 字段, 连接提示同时带上 home 库登录) 从这个版本起
export const HXOA_HOME_SINCE = "2.9.0";
// 2.10.0 起 home 库要单独登记 (home_lib), 只有登记过的才能被关联, 面板里与项目工作区分开列
export const HXOA_HOMELIB_SINCE = "2.10.0";
// 读副本认 relay 连接 hello 的 listen: false, 拨号带 ro=1 (HX-AIOA #1730): 没有 listen 的令牌只给这个版本起的主机
export const HXOA_RELAY_RO_SINCE = "2.31.16";

export const PATH_HXOA = `${API_V1}/hxoa`;
export const PATH_HXOA_ONE = `${API_V1}/hxoa/{id}`;
export const PATH_HXOA_STATE = `${API_V1}/hxoa/{id}/state`;
export const PATH_HXOA_BROWSE = `${API_V1}/hxoa/{id}/browse`;
export const PATH_HXOA_MKDIR = `${API_V1}/hxoa/{id}/mkdir`;
export const PATH_HXOA_WS = `${API_V1}/hxoa/{id}/workspaces`;
export const PATH_HXOA_WS_ONE = `${API_V1}/hxoa/{id}/workspaces/{ws}`;
export const PATH_HXOA_WS_TOKENS = `${API_V1}/hxoa/{id}/workspaces/{ws}/tokens`;
// 给工作区新建一个 home 库 (同级目录) 并关联上
export const PATH_HXOA_WS_HOME = `${API_V1}/hxoa/{id}/workspaces/{ws}/home`;
export const PATH_HXOA_TOKEN = `${API_V1}/hxoa/{id}/tokens/{tok}`;
export const PATH_HXOA_TOKEN_PROMPT = `${API_V1}/hxoa/{id}/tokens/{tok}/prompt`;
export const PATH_HXOA_TOKEN_MERGE = `${API_V1}/hxoa/{id}/tokens/{tok}/merge`;

// hxoa 的 /v1/admin/hello: 版本, 管理令牌名, 公网地址
export type HxoaHello = { server: string; admin: string; publicUrl: string };
// 一条接入; hello 缺省 = 这次没连上, error 是原因; kind 为 agent 时是旧版工作区令牌
export type HxoaConn = { id: string; name: string; base: string; at: number; kind: string; hello?: HxoaHello; error?: string };
export type HxoaConnInput = { name: string; base: string; token: string };

// worker 模式下连接令牌自己的工作树状态
export type HxoaWorker = { exists: boolean; branch: string; ahead?: string; behind?: string; dirty?: string[] };
// 连接令牌: 不含密钥本身, 要密钥就取连接提示; home 是它在 home 库里配对的令牌, auto 表示是配对时自动建的 (没人指向就被 hxoa 回收)
// ro: 只读 (不能写, 执行, 合并); paths: 只开放工作区里这些目录 (hxoa#29); 老 hxoad 不给就当没有限制
// temp: Agent 调度用的临时连接 (映射颁发的), 列表里折叠, 闲置过交接期由 hxoad 回收; recycleAt 是一直闲着的话哪天回收; keep 是主人标了保留 (hxoa#87, #1063)
export type HxoaToken = { id: string; label: string; online: boolean; lastSeen?: string; lastIp?: string; ops: number; worker?: HxoaWorker; home?: string; auto?: boolean; ro?: boolean; paths?: string[]; temp?: boolean; keep?: boolean; recycleAt?: string };
// home 是关联的 home 库 (另一个工作区的 id); homeLib 表示它自己是登记过的 home 库 (hxoa 2.10.0+)
// remotes: git 远端 (新版 hxoad 才给, #749 按它认不同机器上的同一工作区)
export type HxoaRemote = { name: string; url: string };
// temp: Agent 自己登记的临时工作区 (用户在面板加的永远不是, 永不回收); tempTokens: tokens 里临时连接的个数 (hxoa#87)
export type HxoaWorkspace = { id: string; name: string; path: string; workers: boolean; exec: boolean; git: boolean; branch?: string; home?: string; homeLib?: boolean; remotes?: HxoaRemote[]; online: number; tokens: HxoaToken[]; temp?: boolean; tempTokens?: number };
// "代码位置" (#2426): 一台电脑上 hxoa 管的代码目录; 与 "工作区 → 项目 → 群" 的工作区不是一回事, 新代码用这个名字, 存储键不改
export type HxoaCodeSite = HxoaWorkspace;
export const CODE_SITE_TEXT = "代码位置";
export type HxoaTunnel = { mode: string; state: string; url?: string; error?: string };
// hxoad 自己每分钟从公网探一次 /v1/hello (state.reach): last 是最近一次, downSince 是这一串失败的第一次; 老 hxoad 不给
export type HxoaReachLast = { ok: boolean; at: string; ms: number; via?: string; detail?: string };
export type HxoaReach = { last?: HxoaReachLast; downSince?: string; url?: string };
export type HxoaState = { server: string; publicUrl: string; tunnel?: HxoaTunnel; reach?: HxoaReach; workspaces: HxoaWorkspace[] };
export type HxoaBrowse = { path: string; parent: string; dirs: string[]; git: boolean };
export type HxoaWsInput = { name: string; path: string; workers: boolean; exec: boolean; homeLib?: boolean };
// home 为 "" 时取消关联
export type HxoaWsPatch = { name?: string; workers?: boolean; exec?: boolean; home?: string; homeLib?: boolean };
export type HxoaNewToken = { token: HxoaToken; prompt: string };
// 新建的 home 库: 工作区 id 与目录
export type HxoaNewHome = { id: string; path: string };

// 复制连接提示前先验公网可达 (#626, 照 hxoa 本机面板 PromptDialog): 端上探测公网地址, 隧道已报错直接判不通; 两端同一套文案
export type HxoaProbe = { state: "checking" } | { state: "ok"; ms: number } | { state: "bad"; detail: string };
export const HXOA_REACH_TIMEOUT_MS = 8000;
export const HXOA_REACH_TEXT = {
  checking: "正在从这台设备验证公网地址能连进来",
  ok: (ms: number) => `公网可达 (${ms} ms), AI 能用它连进来`,
  bad: "公网现在连不上, 粘贴给 AI 也连不进来",
  fix: "先在 hxoa 面板的 公网访问 页修好, 或换一种穿透方式, 再复制",
  noUrl: "这台 hxoa 还没有公网地址",
  timeout: "连接超时",
  copy: "复制",
  copyAnyway: "仍然复制",
  // 放进输入框同样是把提示交给 AI, 不通时一样写 "仍然" (#630 交互评审)
  put: "放进输入框",
  putAnyway: "仍然放进输入框",
} as const;
/** 不用探测就能下结论的: 没有公网地址, 或隧道自己报了错; 其余返回 null 去探测。 */
export function hxoaReachKnown(s: Pick<HxoaState, "publicUrl" | "tunnel">): HxoaProbe | null {
  if (!s.publicUrl) return { state: "bad", detail: HXOA_REACH_TEXT.noUrl };
  return s.tunnel?.error ? { state: "bad", detail: s.tunnel.error } : null;
}
// 删连接令牌先确认: 用它连着的 Agent 立刻断开
export const hxoaDropTitle = (label: string): string => `删除令牌 ${label}?`;
export const HXOA_DROP_NOTE = "用这个令牌连着的 Agent 会立刻断开, 不能恢复。";
// 读不到工作区时的出错态: 原因原样, 再给出路 (同接入窗口 502)
export const HXOA_LOAD_FAIL = "读不到这台 hxoa 的工作区";
export const HXOA_LOAD_FIX = "确认本机 hxoad 在运行, 再点重试";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const NAME_MAX = 40;
const PATH_MAX = 1024;
// 与 hxoa 的身份名规则一致
const LABEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/;

/** 新接入: 名字 1~40 字, 地址必须是 https (本机调试允许 http://localhost / 127.0.0.1), 令牌是 hxadm_ 开头的管理令牌。 */
export function parseHxoaConn(raw: unknown): HxoaConnInput | string {
  if (!isObj(raw)) return "需要 { name, base, token }";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name.length > NAME_MAX) return "name 为 1 到 40 字";
  const token = typeof raw.token === "string" ? raw.token.trim() : "";
  if (!token.startsWith(HXOA_ADMIN_PREFIX) || token.length > 512) return "token 是 hxoa 面板 远程管理 里建的管理令牌 (hxadm_ 开头)";
  if (typeof raw.base !== "string") return "base 是 hxoa 服务地址";
  let u: URL;
  try {
    u = new URL(raw.base.trim());
  } catch {
    return "base 不是网址";
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return "base 需要 https";
  if (u.username || u.password || u.search || u.hash) return "base 只写地址, 不带账号, 参数";
  return { name, base: u.origin + u.pathname.replace(/\/+$/, ""), token };
}

const absPath = (v: unknown) => typeof v === "string" && v.trim().length > 0 && v.length <= PATH_MAX && !v.includes("\0");

/** 添加工作区: path 是 hxoa 所在机器上的绝对路径 (或 ~ 开头)。 */
export function parseHxoaWs(raw: unknown): HxoaWsInput | string {
  if (!isObj(raw) || !absPath(raw.path)) return "path 是目录路径";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length > NAME_MAX) return "name 最多 40 字";
  return { name, path: (raw.path as string).trim(), workers: raw.workers === true, exec: raw.exec !== false, ...(raw.homeLib === true ? { homeLib: true } : {}) };
}

export function parseHxoaWsPatch(raw: unknown): HxoaWsPatch | string {
  if (!isObj(raw)) return "需要 { name?, workers?, exec?, home?, homeLib? }";
  const out: HxoaWsPatch = {};
  if (raw.name !== undefined) {
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name || name.length > NAME_MAX) return "name 为 1 到 40 字";
    out.name = name;
  }
  for (const k of ["workers", "exec", "homeLib"] as const) {
    if (raw[k] === undefined) continue;
    if (typeof raw[k] !== "boolean") return `${k} 是布尔值`;
    out[k] = raw[k] as boolean;
  }
  if (raw.home !== undefined) {
    if (typeof raw.home !== "string" || (raw.home !== "" && !isHxoaId(raw.home))) return "home 是工作区 id, 空字符串取消关联";
    out.home = raw.home;
  }
  return Object.keys(out).length ? out : "没有要改的";
}

const LABEL_MAX = 32;
/** 把 Agent 名 (可带空格与中文) 换成 hxoa 认的身份名: 小写, 别的字符换成 -, 去掉开头的符号, 最长 32; 一个字不剩时用 fallback。 */
export function hxoaLabelOf(name: string, fallback = "agent"): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, LABEL_MAX);
  return LABEL_RE.test(s) ? s : fallback;
}

/** 同工作区里身份名唯一 (hxoad 拿它当身份与分支名): 被占就取 base-2, base-3 ... 第一个空闲的, 超长时截 base 保住后缀。 */
export function hxoaFreeLabel(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const tail = `-${n}`;
    const s = base.slice(0, LABEL_MAX - tail.length) + tail;
    if (!used.has(s)) return s;
  }
}

/** 连接令牌的身份名: 字母数字 . _ -, 最长 32。 */
export function parseHxoaLabel(raw: unknown): string {
  const label = isObj(raw) && typeof raw.label === "string" ? raw.label.trim() : "";
  return LABEL_RE.test(label) ? label : "";
}

/** 新建文件夹: 上级目录 + 一段名字, 名字不能含 / 或 \。 */
export function parseHxoaMkdir(raw: unknown): { parent: string; name: string } | string {
  if (!isObj(raw) || !absPath(raw.parent)) return "parent 是上级目录";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name === "." || name === ".." || name.length > 255 || /[/\\\0]/.test(name)) return "文件夹名不能为空, 不能含 / 或 \\";
  return { parent: (raw.parent as string).trim(), name };
}

/** 新建 home 库的文件夹名 (建在工作区的同级目录): 规则同新建文件夹, 最多 40 字。 */
export function parseHxoaHomeName(raw: unknown): string | { error: string } {
  const name = isObj(raw) && typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || name === "." || name === ".." || name.length > NAME_MAX || /[/\\\0]/.test(name)) return { error: "home 库文件夹名为 1 到 40 字, 不能含 / 或 \\" };
  return name;
}

/** 工作区路径的上级目录 (hxoa 那台机器的路径, / 或 \ 分隔); 已是根时原样返回。 */
export function hxoaParentDir(path: string): string {
  const p = path.replace(/[/\\]+$/, "");
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  if (i < 0) return path;
  return i === 0 ? p.slice(0, 1) : p.slice(0, i);
}

/** 新建 home 库的默认文件夹名。 */
export const hxoaHomeDefault = (w: { name: string; path: string }) => `${(w.name || w.path.split(/[/\\]/).filter(Boolean).pop() || "project").slice(0, 35)}-home`;

/** hxoa 的 id 都是十六进制, 拼进路径前先校验, 防止转发到别的接口。 */
export const isHxoaId = (s: string) => /^[0-9a-f]{1,32}$/.test(s);

/** 版本串 (hxoad/2.9.0 或 2.9.0) 是否不低于 since; 读不出版本当作不支持。 */
export function hxoaAtLeast(server: string, since: string): boolean {
  const nums = (v: string) => (v.match(/(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
  const a = nums(server);
  const b = nums(since);
  if (a.length !== 3) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return true;
}

/** 关联 home 库的规则 (同 hxoa): 不能关联自己; 被别人当 home 库的不能再关联; 已关联 home 库的不能当别人的 home 库。 */
export function hxoaHomeChoices(all: HxoaWorkspace[], ws: string, server = ""): { usedBy: HxoaWorkspace[]; choices: HxoaWorkspace[] } {
  const usedBy = all.filter((w) => w.home === ws);
  if (hxoaHomeLibs(server)) {
    // 2.10.0+: 只有登记过的 home 库能选, home 库自己不能再关联
    const self = all.find((w) => w.id === ws);
    return { usedBy, choices: self?.homeLib ? [] : all.filter((w) => w.homeLib && w.id !== ws) };
  }
  return { usedBy, choices: usedBy.length ? [] : all.filter((w) => w.id !== ws && !w.home) };
}

/** 这台 hxoa 是否按 "home 库单独登记" 的规则 (2.10.0+)。 */
export const hxoaHomeLibs = (server: string) => hxoaAtLeast(server, HXOA_HOMELIB_SINCE);

/** 是不是 home 库: 2.10.0+ 看登记, 更早的看有没有项目关联它。 */
export const hxoaIsHomeLib = (w: HxoaWorkspace, all: HxoaWorkspace[]) => w.homeLib === true || all.some((x) => x.home === w.id);

/** 项目工作区与 home 库分开列 (与 hxoa 面板一致)。 */
export function hxoaSplit(all: HxoaWorkspace[]): { projects: HxoaWorkspace[]; libs: HxoaWorkspace[] } {
  const libs = all.filter((w) => hxoaIsHomeLib(w, all));
  return { projects: all.filter((w) => !libs.includes(w)), libs };
}

// Agent 临时工作区 (#1063): 每个连接令牌在 worker 模式下就是一个工作树, Agent 调度一次建一个, 几十上百个会把用户自己的挤掉。
// 用户自己建的 (面板 / hxoa 本机面板) 照常列; AIOA 颁发给 Agent 的 (p_hengxin666_hxoa_links 与待补删的 p_hengxin666_hxoa_unrevoked) 和只为它们配对自动建的 home 库令牌算临时, 收进默认收起的一段
export const HXOA_TEMP_TEXT = {
  title: "Agent 临时工作区",
  summary: (n: number, online: number) => `${n} 个, ${online} 在线`,
  badge: (n: number) => `Agent 临时 ${n}`,
  wsTitle: (n: number) => `Agent 临时工作区 · ${n} 个`,
  empty: "还没有你自己的连接令牌",
} as const;

/**
 * 令牌分成 我的 / Agent 临时: issued 是 AIOA 颁发给 Agent 的令牌 id; hxoad 配对自动建的 (auto) 跟着配它的那把走,
 * 被我的令牌指着 (home) 就算我的, 否则算临时。两组都保持原顺序。
 */
export function hxoaSplitTokens(tokens: readonly HxoaToken[], issued: ReadonlySet<string>, all: readonly HxoaToken[] = tokens): { mine: HxoaToken[]; temp: HxoaToken[] } {
  // hxoad 2.30.8+ 自己也标 temp (hxoa#87): 别的 AIOA 或程序颁发的临时连接也收进来
  const given = (t: HxoaToken) => issued.has(t.id) || t.temp === true;
  const homeOfMine = new Set(all.filter((t) => !t.auto && !given(t) && t.home).map((t) => t.home!));
  const isTemp = (t: HxoaToken) => given(t) || (t.auto === true && !homeOfMine.has(t.id));
  return { mine: tokens.filter((t) => !isTemp(t)), temp: tokens.filter(isTemp) };
}
