import type { MajorChange } from "./agent-skill";
import type { TodoReview } from "./todo-review";
import { API_V1 } from "./constants";
import { SPACE_TABS, isSpaceTab, type Space } from "./space";
import type { PluginAllow } from "./plugin-api";
import type { PluginTrust, PluginTrustLog } from "./plugin-trust";
import type { ClientDecl } from "./client-caps";
import { clientFieldsError, type ClientFit } from "./plugin-clients";
import { PLUGIN_API_LEGACY, checkExtras, isPluginId, type PluginExtras } from "./plugin-v2";
import { showError, type GalleryShot, type PluginCategory, type PluginFacets, type PluginShow } from "./plugin-show";
import { PLUGIN_KIND_THEME } from "./plugin-theme";
import type { ThemeShown } from "./plugin-theme-index";

export { isPluginId };

// 插件 = 一个群 + 一个 Agent (提示词模板) + 一份工作台布局, 不在设备上执行任何代码
// 市场是仓库里的 plugins/ 目录: index.json 列出插件, 每个插件一个目录 (plugin.json, 介绍, 提示词)
export const PLUGIN_INDEX_FILE = "index.json";
export const PLUGIN_MANIFEST_FILE = "plugin.json";
export const PLUGIN_CHANNEL_PREFIX = "plugin-";
export const PLUGIN_SPACE_PREFIX = "plugin-";
// 模板占位符: 安装时替换成这个插件实例的群和服务地址
export const PLUGIN_VAR_CHANNEL = "{{channel}}";
export const PLUGIN_VAR_TITLE = "{{title}}";
export const PLUGIN_VAR_BASE = "{{base}}";
export const MAX_PLUGIN_TEXT = 32_000;
export const MAX_PLUGINS = 24;

export type PluginEntry = {
  id: string;
  name: string;
  summary: string;
  version: string;
  icon?: string;
  tags?: string[];
  author?: string;
  // 来自哪个市场源 (服务端补上, 官方源也写); 索引里可以内嵌清单 (manifest), 服务端用完就去掉, 不下发
  source?: string;
  // 第三方源的名字, 列表上标出来; 官方源不带
  sourceName?: string;
  // 按端兼容 (#156): index.json 带上, 列表不拉清单就能按端判断
  clients?: ClientDecl[];
  engines?: PluginExtras["engines"];
  // 谁能用, 数据归谁 (#198)
  tenancy?: PluginExtras["tenancy"];
  // 市场展示 (#203): 受控分类; 图标图片的代理地址 (拉不到用 icon, 再不行用 puzzle); 服务端从清单推出的分面
  category?: PluginCategory[];
  iconUrl?: string;
  facets?: PluginFacets;
  // 主题插件 (hxTheme 1): 服务端从索引内嵌的主题文件算的预览, 卡片直接画迷你窗口
  themes?: ThemeShown[];
};
// assets: 建索引时算的 "插件目录内路径 -> sha256", 服务端代理图片时核对
// themeFiles: 建索引时内嵌的主题文件原文 (themes/<主题 id>.json -> 内容), 服务端算预览与放行快照用, 不下发
export type PluginIndex = { name?: string; plugins: (PluginEntry & { manifest?: unknown; assets?: Record<string, string>; themeFiles?: Record<string, unknown> })[] };

// readme 与 prompt 是插件目录里的相对文件名; readme 可以是 .md 或 .html
// 依赖: optional 为真时没装也能用, 只是少了相关功能
export type PluginDep = { id: string; optional?: boolean };
// base 插件 (如 GitHub 授权) 不建群不带 Agent, 只提供能力给别的插件用
export type PluginManifest = PluginEntry & {
  readme: string;
  // 纯主题插件 (kind: "theme") 没有 Agent, 可以不写
  prompt?: string;
  base?: boolean;
  deps?: PluginDep[];
  group: { title: string };
  // interval: 建议的定时 (秒); task: 一句话任务, 写进接入语, 详细规则在专属指令里; api 2 可以不要 Agent (只启用, 不安装)
  agent?: PluginAgent;
  space?: Space;
} & PluginExtras &
  PluginShow;

// skill: 插件 skill 的版本 "大.小", 文件在插件目录 skill/ 下 (见 agent-skill.ts); changes: 每个大版本的说明
export type PluginAgent = { name: string; schedule?: string; interval?: number; task?: string; skill?: string; changes?: MajorChange[] };

export type PluginInstall = {
  id: string;
  version: string;
  name: string;
  channel: string;
  space?: string;
  keyId: string;
  installed: number;
  // 上次更新时间; 没更新过就没有
  updated?: number;
  // 自动更新, 缺省为开: 市场版本变了就在下次打开市场或 Agent 拉指令时换成新版
  auto?: boolean;
  // 声明的依赖插件 id; base 插件的 channel 与 keyId 为空
  deps?: string[];
  base?: boolean;
};

// PATCH /api/v1/plugins/{id} 的请求体
export type PluginSettings = { auto: boolean };

// 市场列表: 每项带本机安装状态; error 为拉取市场失败的原因 (已安装的照常返回)
// allowed: 管理员放行的版本; 没放行的也列出来, 方便管理员放行
// enabled: 本账号启用了 (无 Agent 的插件没有安装记录, 靠这个归到 "已安装")
// dev: 开发模式装的本地插件 (不在市场里); foreign: 别人的开发插件, 只有主人看得到, 只能撤
// client: 对请求方这个端与构建号的级别 (#156)
export type PluginList = { plugins: (PluginEntry & { installed?: PluginInstall; allowed?: PluginAllow; enabled?: true; dev?: true; foreign?: true; client?: ClientFit })[]; error?: string; admin?: boolean; owner?: boolean };
// task: 插件的任务提示词 (已代入群和服务地址, 不含密钥), 可单独复制给任何 Agent; 未安装时按默认群预览
export type PluginDetail = { manifest: PluginManifest; readme: string; readmeType: "markdown" | "html"; installed?: PluginInstall; allowed?: PluginAllow; task?: string; admin?: boolean; owner?: boolean; deploy?: boolean; foreign?: boolean; source?: string; digest?: string; gone?: boolean; trustable?: boolean; trust?: PluginTrust; trustLog?: PluginTrustLog[]; iconUrl?: string; gallery?: GalleryShot[]; facets?: PluginFacets; themes?: ThemeShown[] };
// iconUrl, gallery, facets (#203): 图标与截图的代理地址 (只在市场里有这个版本的图时给), 派生分面; themes: 主题预览 (同 PluginEntry.themes)
// trustable: 主人可以对它开始终信任 (已放行, 不是开发插件); trust: 开着时的设置; trustLog: 它最近的自动放行记录 (#202)
// source: 第三方市场源的名字, 官方源不带; digest: 第三方插件的内容摘要, 放行时原样带回; gone: 市场里已没有, 显示的是放行时的快照
// deploy: 服务端插件, 数据属于整个部署, 只看主人的启用 (子号不用启用)
// 安装结果, 只返回这一次: prompt 是一段接入语 (文档链接, 定时任务, 密钥), 整段复制给任何 Agent; key 另给一份方便单独复制
export type PluginInstalled = { install: PluginInstall; prompt: string; key: string };

// 待办: 挂在群下, 群里的 Agent 写, 主人在 App 里勾选
// open 待进行, hold 挂起, doing 进行中, needs_verify 待验收 (负责人已停下, 等评审加 CI 或主人勾, #2422), done 已完成; dropped 是旧数据的放弃, 界面按已完成划掉
export const TODO_STATES = ["open", "hold", "doing", "needs_verify", "done", "dropped"] as const;
export type TodoState = (typeof TODO_STATES)[number];
export const TODO_PRIORITIES = [1, 2, 3] as const;
export type TodoPriority = (typeof TODO_PRIORITIES)[number];
export const MAX_TODOS = 500;
export const MAX_TODO_NOTE = 2000;
export const MAX_TODO_BATCH = 50;
// 先后依赖 (#1100): 一条待办最多挂几个前置
export const MAX_TODO_AFTER = 20;
export const TODO_SYNC_TOPIC = "todos";
// 分区 (#105): 生活, 开发这类自由文字; 不填时开发类 (关联了仓库) 归 "开发", 其余归 "未分区"
export const MAX_TODO_AREA = 20;
// 提醒提前量 (分钟) 上限 30 天; 周期每 n 个单位一次
export const MAX_TODO_REMIND = 43_200;
export const MAX_TODO_EVERY = 365;
export const TODO_EVERY_UNITS = ["day", "week", "month", "year"] as const;
export type TodoEveryUnit = (typeof TODO_EVERY_UNITS)[number];
// tz 是写入端的时区偏移 (分钟, 东为正), 按月 / 年推下一期时按当地日历算, 不填按 +8;
// day 是按月 / 年时锚定的日 (31 号在短月落到月底, 下个月回到 31 号), 不填时第一次推期由服务端记下
export type TodoEvery = { unit: TodoEveryUnit; n: number; tz?: number; day?: number };
// 截止时间上限 (JS Date 能表示的最大毫秒数)
export const MAX_TODO_DUE = 8.64e15;

export type TodoItem = {
  id: string;
  title: string;
  note?: string;
  state: TodoState;
  prio: TodoPriority;
  // 来源消息的 seq, 客户端点它跳回原消息
  src?: number;
  // 关联的仓库 (owner/name) 与 issue 号; parent 是父待办的 id, 用于树形展示
  repo?: string;
  issue?: number;
  parent?: string;
  // 服务端从 GitHub 同步的 issue 状态, 只读
  gh?: TodoGh;
  created: number;
  updated: number;
  // 进入 done 的时间
  doneAt?: number;
  // 分区; 截止时间 (毫秒); 提前几分钟提醒 (0 为到点); alarm 为真时手机按闹钟响铃; star 重点 (上总览)
  area?: string;
  due?: number;
  remind?: number;
  alarm?: boolean;
  star?: boolean;
  // 周期: 完成时服务端把 due 推到下一期并回到 open; runs 已完成几期, lastDone 上一期完成时间,
  // prevDue 推期前的截止 (撤销上次完成时用它退回去)
  every?: TodoEvery;
  runs?: number;
  lastDone?: number;
  prevDue?: number;
  // 任务看板 (#1062): lead 是派活方 (调度方 Agent) 的名字, leadId 是它的令牌 id, 都由服务端按令牌盖上;
  // who 是派给谁在做, link 是关联的 issue / PR 地址
  lead?: string;
  leadId?: string;
  who?: string;
  link?: string;
  // 先后依赖 (#1100): 前置待办的 id (同群, 不带群前缀); 不存在或已删的视为已满足
  after?: string[];
  // 同一件事并到整理员 / App 那条上时, 派活方自己的活 id, 只由服务端写
  bid?: string;
  // 评审件 (#2025): 状态, 等级, 负责人, 图与流转记录, 只由服务端经评审切点写
  review?: TodoReview;
  // 关联的议题 id (#2149): 议题结单, 评审件点头时经切点 todo.topic.follow 跟着改状态
  topic?: number;
};
export type TodoGh = { state: "open" | "closed"; comments: number; parent?: number; subs?: number; title?: string; synced: number };
export type TodoInput = {
  id: string;
  title?: string;
  note?: string | null;
  state?: TodoState;
  prio?: TodoPriority;
  src?: number | null;
  repo?: string | null;
  issue?: number | null;
  parent?: string | null;
  area?: string | null;
  due?: number | null;
  remind?: number | null;
  alarm?: boolean | null;
  star?: boolean | null;
  every?: TodoEvery | null;
  who?: string | null;
  link?: string | null;
  after?: string[] | null;
  topic?: number | null;
  // 只由服务端按外接令牌写, parseTodoInput 不收
  lead?: string;
  leadId?: string;
  bid?: string;
};
export type TodoList = { todos: TodoItem[] };

export const PATH_PLUGINS = `${API_V1}/plugins`;
export const PATH_PLUGIN = `${API_V1}/plugins/{id}`;
export const PATH_PLUGIN_INSTALL = `${API_V1}/plugins/{id}/install`;
export const PATH_PLUGIN_UPDATE = `${API_V1}/plugins/{id}/update`;
export const PATH_TODOS = `${API_V1}/chats/{channel}/todos`;
export const PATH_TODO = `${API_V1}/chats/{channel}/todos/{id}`;
export const PATH_TODOS_SYNC = `${API_V1}/chats/{channel}/todos-sync`;

// 外部接入: 给别的 AI 一把只能碰这个群待办的密钥, 默认 24 小时过期
export const EXT_ACCESS = ["read", "write"] as const;
export type ExtAccess = (typeof EXT_ACCESS)[number];
export const EXT_TTL_HOURS = 24;
export const EXT_MAX_HOURS = 24 * 90;
export type ExtKeyInfo = { id: string; name: string; access: ExtAccess; prefix: string; created: number; expires?: number; used?: number };
// hours 为 0 表示不过期
export type ExtKeyRequest = { name: string; access: ExtAccess; hours?: number };
export type ExtKeyCreated = { info: ExtKeyInfo; key: string; mcp: string; md: string };
export const PATH_TODO_EXT = `${API_V1}/chats/{channel}/todos-ext`;
export const PATH_TODO_EXT_ONE = `${API_V1}/chats/{channel}/todos-ext/{id}`;
export const PATH_EXT_MCP = `${API_V1}/ext/mcp`;
export const PATH_EXT_MD = `${API_V1}/ext/todos.md`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const ID_RE = /^[\w.:-]{1,64}$/;
export const isTopicId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
export const ERR_TODO_TOPIC = "topic 是议题 id (正整数)";
export const isRepoName = (v: unknown): v is string => typeof v === "string" && /^[\w.-]{1,39}\/[\w.-]{1,100}$/.test(v);

// 单条待办的增量: 只校验出现的字段, 新建时由服务端要求 title
export function parseTodoInput(raw: unknown): TodoInput | string {
  if (!isObj(raw)) return "待办必须是对象";
  if (typeof raw.id !== "string" || !ID_RE.test(raw.id)) return "id 只能包含字母数字和 _ . : -, 最多 64 字";
  const out: TodoInput = { id: raw.id };
  if (raw.title !== undefined) {
    if (typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > 200) return "title 为 1 到 200 字";
    out.title = raw.title.trim();
  }
  if (raw.note !== undefined) {
    if (raw.note !== null && !(typeof raw.note === "string" && raw.note.length <= MAX_TODO_NOTE)) return `note 最多 ${MAX_TODO_NOTE} 字`;
    out.note = raw.note as string | null;
  }
  if (raw.state !== undefined) {
    if (!(TODO_STATES as readonly unknown[]).includes(raw.state)) return `state 只能是 ${TODO_STATES.join("/")}`;
    out.state = raw.state as TodoState;
  }
  if (raw.prio !== undefined) {
    if (!(TODO_PRIORITIES as readonly unknown[]).includes(raw.prio)) return "prio 只能是 1 (急) 2 (普通) 3 (以后)";
    out.prio = raw.prio as TodoPriority;
  }
  if (raw.repo !== undefined) {
    if (raw.repo !== null && !isRepoName(raw.repo)) return "repo 写成 owner/name";
    out.repo = raw.repo as string | null;
  }
  if (raw.issue !== undefined) {
    if (raw.issue !== null && !(typeof raw.issue === "number" && Number.isInteger(raw.issue) && raw.issue > 0)) return "issue 必须是正整数";
    out.issue = raw.issue as number | null;
  }
  if (raw.parent !== undefined) {
    if (raw.parent !== null && !(typeof raw.parent === "string" && ID_RE.test(raw.parent))) return "parent 是父待办的 id";
    if (raw.parent === raw.id) return "parent 不能是自己";
    out.parent = raw.parent as string | null;
  }
  if (raw.after !== undefined) {
    if (raw.after !== null) {
      const err = afterShapeError(raw.id, raw.after);
      if (err) return err;
    }
    out.after = raw.after === null ? null : [...new Set(raw.after as string[])];
  }
  if (raw.src !== undefined) {
    if (raw.src !== null && !(typeof raw.src === "number" && Number.isInteger(raw.src) && raw.src > 0)) return "src 必须是消息 seq";
    out.src = raw.src as number | null;
  }
  if (raw.topic !== undefined) {
    if (raw.topic !== null && !isTopicId(raw.topic)) return ERR_TODO_TOPIC;
    out.topic = raw.topic as number | null;
  }
  return parsePlan(raw, out);
}

/** 分区, 截止, 提醒, 周期, 重点 (#105) 的单值校验; 字段间的约束 (提醒与周期要有截止) 由写入端按整行查。 */
export function planError(k: string, v: unknown): string | null {
  if (v === null || v === undefined) return null;
  switch (k) {
    case "area":
      return typeof v === "string" && v.trim() && v.length <= MAX_TODO_AREA ? null : `area 为 1 到 ${MAX_TODO_AREA} 字`;
    case "due":
      return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_TODO_DUE ? null : "due 是毫秒时间戳";
    case "remind":
      return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_TODO_REMIND ? null : `remind 是提前的分钟数 (0 到 ${MAX_TODO_REMIND})`;
    case "alarm":
    case "star":
      return typeof v === "boolean" ? null : `${k} 是 true/false`;
    case "every": {
      const e = v as Partial<TodoEvery>;
      if (!isObj(v) || !(TODO_EVERY_UNITS as readonly unknown[]).includes(e.unit)) return `every.unit 只能是 ${TODO_EVERY_UNITS.join("/")}`;
      if (!(Number.isInteger(e.n) && (e.n as number) >= 1 && (e.n as number) <= MAX_TODO_EVERY)) return `every.n 为 1 到 ${MAX_TODO_EVERY}`;
      if (e.tz !== undefined && !(Number.isInteger(e.tz) && Math.abs(e.tz as number) <= 14 * 60)) return "every.tz 是时区偏移分钟数";
      if (e.day !== undefined && !(Number.isInteger(e.day) && (e.day as number) >= 1 && (e.day as number) <= 31)) return "every.day 是 1 到 31";
      return Object.keys(v).every((x) => ["unit", "n", "tz", "day"].includes(x)) ? null : "every 只能有 unit, n, tz, day";
    }
    default:
      return null;
  }
}

/** after 的形状: 待办 id 数组, 不含自己, 不超过上限; 成环由写入端按整群查 (todo-next.ts afterError)。 */
export function afterShapeError(id: string, v: unknown): string | null {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && ID_RE.test(x))) return "after 是前置待办 id 的数组";
  if (new Set(v).size > MAX_TODO_AFTER) return `after 最多 ${MAX_TODO_AFTER} 个前置`;
  if (v.includes(id)) return "after 不能含自己";
  return null;
}

export const TODO_PLAN_KEYS = ["area", "due", "remind", "alarm", "star", "every"] as const;
// 任务看板 (#1062) 里 Agent 能写的两项: 在做的人, 关联地址
export const TODO_BOARD_KEYS = ["who", "link"] as const;
export const MAX_TODO_WHO = 40;
export const MAX_TODO_LINK = 300;

/** who / link 的单值校验, null 表示清掉。 */
export function boardError(k: string, v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (k === "who") return typeof v === "string" && v.trim() && v.length <= MAX_TODO_WHO ? null : `who 为 1 到 ${MAX_TODO_WHO} 字`;
  if (k === "link") return typeof v === "string" && /^https:\/\/\S+$/.test(v) && v.length <= MAX_TODO_LINK ? null : `link 是 https 地址, 最多 ${MAX_TODO_LINK} 字`;
  return null;
}

function parsePlan(raw: Record<string, unknown>, out: TodoInput): TodoInput | string {
  for (const k of TODO_BOARD_KEYS) {
    if (raw[k] === undefined) continue;
    const err = boardError(k, raw[k]);
    if (err) return err;
    out[k] = typeof raw[k] === "string" ? (raw[k] as string).trim() : null;
  }
  for (const k of TODO_PLAN_KEYS) {
    if (raw[k] === undefined) continue;
    const err = planError(k, raw[k]);
    if (err) return err;
    (out as Record<string, unknown>)[k] = typeof raw[k] === "string" ? (raw[k] as string).trim() : raw[k];
  }
  return out;
}

const MANIFEST_TEXT = ["name", "summary", "version", "readme"];

// 市场的 plugin.json: 字段不全或格式不对就不让装
export function parseManifest(raw: unknown): PluginManifest | string {
  if (!isObj(raw)) return "plugin.json 必须是对象";
  if (!isPluginId(raw.id)) return "id 只能是 <GitHub 登录名>.<名字> (旧插件为小写字母数字和 -)";
  // 纯主题插件不带 Agent, 没有提示词也行; 写了照样校验
  const noPrompt = raw.kind === PLUGIN_KIND_THEME && raw.prompt === undefined;
  for (const k of noPrompt ? MANIFEST_TEXT : [...MANIFEST_TEXT, "prompt"]) {
    if (typeof raw[k] !== "string" || !raw[k]) return `缺少 ${k}`;
  }
  if (!/^[\w.-]+\.(md|html)$/.test(raw.readme as string)) return "readme 必须是插件目录里的 .md 或 .html 文件";
  if (!noPrompt && !/^[\w.-]+\.md$/.test(raw.prompt as string)) return "prompt 必须是插件目录里的 .md 文件";
  if (raw.deps !== undefined && !(Array.isArray(raw.deps) && raw.deps.every((d) => isObj(d) && isPluginId(d.id)))) return "deps 是 [{ id, optional }]";
  // base 插件 (旧格式) 不建群不带 Agent: 补上群标题, 不补 Agent, 按无 Agent 插件处理 (只启用不安装)
  // 扩展字段 (如纯主题插件的 themes) 照样校验
  if (raw.base === true) return checkExtras(raw) ?? clientFieldsError(raw) ?? showError(raw) ?? ({ ...raw, group: { title: String(raw.name) } } as unknown as PluginManifest);
  if (!isObj(raw.group) || typeof raw.group.title !== "string" || !raw.group.title) return "缺少 group.title";
  // 旧清单 (api 1) 就是 "群 + Agent", 必须有 Agent; api 2 的 Agent 可选
  if (raw.agent !== undefined || (raw.api ?? PLUGIN_API_LEGACY) === PLUGIN_API_LEGACY) {
    if (!isObj(raw.agent) || typeof raw.agent.name !== "string" || !raw.agent.name.trim()) return "缺少 agent.name";
  }
  if (raw.space !== undefined && !isObj(raw.space)) return "space 必须是工作台布局对象";
  if (isObj(raw.space) && raw.space.tab !== undefined && !isSpaceTab(raw.space.tab)) return `space.tab 只能是 ${SPACE_TABS.join("/")}`;
  const extra = checkExtras(raw) ?? clientFieldsError(raw) ?? showError(raw);
  if (extra) return extra;
  return raw as unknown as PluginManifest;
}
