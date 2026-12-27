import { GH_LEGACY_ID, GH_PLUGIN_ID, GH_SERVICE } from "./gh";
import { MAX_TODO_NOTE, TODO_BOARD_KEYS, afterShapeError, boardError, PLUGIN_CHANNEL_PREFIX, PLUGIN_SPACE_PREFIX, TODO_PLAN_KEYS, TODO_PRIORITIES, TODO_STATES, ERR_TODO_TOPIC, isRepoName, isTopicId, planError, type TodoEvery, type TodoGh, type TodoItem, type TodoPriority, type TodoState } from "./plugin";
import type { PDataItem } from "./plugin-api";
import { PERM_DATA_OWN, PLUGIN_API, type FieldType, type PluginExtras } from "./plugin-v2";
import { MAX_BOARD_ID } from "./todo-board";
import { TODO_ACTIONS } from "./plugin-todo-actions";
import { reviewOf, type TodoReview } from "./todo-review";
import type { MountDecl } from "./ui-slots";

// 待办插件 (#101): 旧 id todo 改成 hengxin666.todo, 数据从专用 todo 表搬进 pdata 的 items 集合
export const TODO_PLUGIN = "hengxin666.todo";
export const TODO_LEGACY_ID = "todo";
export const TODO_COLL = "items";
// 依赖流界面 (#1104): 接下来 + 分区的列表轨道与关系图, 服务端插件出, 两端通用渲染
export const TODO_FLOW_VIEW = "hengxin666.todo.flow";
// 外部接入 (#1362): 插件详情 plugin.detail 里发, 列, 吊销只碰待办的接入密钥; 原来安卓手写
export const TODO_EXT_VIEW = "hengxin666.todo.ext";
// 共享给我的待办 (#1362): 插件空间面板 space.panel, 按所有者与分区列行, 可编辑的能勾完成; 原来安卓手写
export const TODO_SHARED_VIEW = "hengxin666.todo.shared";
// 待办看板 (#1309): 接下来 / 派活方 / 看板 / 分区 / 截止 / 日期 / 仓库, 筛选与共享来源都由插件出; 原来两端各写一份
export const TODO_BOARD_VIEW = "hengxin666.todo.board";
// 整页看板挂 app.page (总览, 群里的待办页, ctx.path 写 chat/<群>), 空间整页挂 space.panel
export const TODO_BOARD_PAGE = "hengxin666.todo.board";
export const TODO_BOARD_PANEL = "hengxin666.todo.board.panel";
// 精简列表 (#1311): 插件空间面板 space.panel, 存量工作台里的旧 todo 组件也按它显示 (legacy); 重点待办挂总览卡片; 消息下挂的待办挂 chat.message
export const TODO_LIST_VIEW = "hengxin666.todo.list";
export const TODO_FOCUS_VIEW = "hengxin666.todo.focus";
export const TODO_CHIPS_VIEW = "hengxin666.todo.chips";
export const TODO_ITEM_LEGACY = "todo";
export const todoBoardPath = (channel?: string): string => (channel ? `chat/${channel}` : "");
export const MAX_TODO_TITLE = 200;
export const MAX_TODO_LEAD = 40;

// 旧 id -> 新 id: 旧客户端和旧书签里的路径照常能用
const ALIASES = new Map([
  [TODO_LEGACY_ID, TODO_PLUGIN],
  [GH_LEGACY_ID, GH_PLUGIN_ID],
]);
// 改过 id 的插件沿用旧 id 的群与工作台 (plugin-todo), 客户端书签与已有群不失效
const SLOTS = new Map([[TODO_PLUGIN, TODO_LEGACY_ID]]);
export const resolvePluginId = (id: string): string => ALIASES.get(id) ?? id;
export const pluginChannel = (id: string): string => `${PLUGIN_CHANNEL_PREFIX}${SLOTS.get(id) ?? id}`;
export const pluginSpaceId = (id: string): string => `${PLUGIN_SPACE_PREFIX}${SLOTS.get(id) ?? id}`;

const STR: FieldType = "string";
const NUM: FieldType = "number";
const OBJ: FieldType = "object";
const BOOL: FieldType = "boolean";
const ARR: FieldType = "array";
// repo / issue / parent 关联 GitHub issue 与父待办; gh 是服务端同步的 issue 状态; doneAt 是完成时间
export const TODO_FIELDS: Record<string, FieldType> = { channel: STR, title: STR, note: STR, state: STR, prio: NUM, src: NUM, created: NUM, repo: STR, issue: NUM, parent: STR, gh: OBJ, doneAt: NUM,
  // 分区 / 截止 / 提醒 / 周期 / 重点 (#105); runs 与 lastDone 由服务端在周期待办完成时维护
  area: STR, due: NUM, remind: NUM, alarm: BOOL, star: BOOL, every: OBJ, runs: NUM, lastDone: NUM, prevDue: NUM,
  // 任务看板 (#1062): 派活方名字与令牌 id (服务端盖), 在做的人, 关联地址
  lead: STR, leadId: STR, who: STR, link: STR,
  // 先后依赖 (#1100): 前置待办 id; bid 是并进来的看板活 id (服务端写)
  after: ARR, bid: STR,
  // 评审件 (#2025): 服务端经评审切点写
  review: OBJ,
  // 关联的议题 id (#2149)
  topic: NUM };
// 共享我的分区 (#204, #1362): 原来安卓看板顶上手写的 "共享" 片, 改成命令 run.share 打开内核共享面板
export const TODO_COMMANDS = [{ id: "hengxin666.todo.share", title: "共享我的待办分区", icon: "users", run: { share: "area" } }];
export const TODO_VIEWS = [
  { id: TODO_FLOW_VIEW, title: "接下来" },
  { id: TODO_EXT_VIEW, title: "外部接入" },
  { id: TODO_SHARED_VIEW, title: "共享给我的" },
  { id: TODO_BOARD_VIEW, title: "待办看板" },
  { id: TODO_LIST_VIEW, title: "待办", legacy: TODO_ITEM_LEGACY },
  { id: TODO_FOCUS_VIEW, title: "重点待办" },
  { id: TODO_CHIPS_VIEW, title: "消息生出的待办" },
];
export const TODO_MOUNTS: MountDecl[] = [
  { id: "hengxin666.todo.ext", slot: "plugin.detail", view: TODO_EXT_VIEW, title: "外部接入", icon: "key-round", summary: "让 Hark, Claude, Cursor 等直接读写待办的密钥" },
  { id: "hengxin666.todo.shared", slot: "space.panel", view: TODO_SHARED_VIEW, title: "共享给我的", icon: "users", summary: "别人共享给你的待办分区" },
  { id: TODO_BOARD_PAGE, slot: "app.page", view: TODO_BOARD_VIEW, title: "待办看板", icon: "list-checks", summary: "按看法, 筛选与来源看全部待办", entry: false },
  { id: TODO_BOARD_PANEL, slot: "space.panel", view: TODO_BOARD_VIEW, title: "待办看板", icon: "list-checks", summary: "待办空间的整页看板" },
  { id: TODO_LIST_VIEW, slot: "space.panel", view: TODO_LIST_VIEW, title: "待办", icon: "list-checks", summary: "没完成的待办, 截止近的在前" },
  { id: TODO_FOCUS_VIEW, slot: "overview.card", view: TODO_FOCUS_VIEW, title: "重点待办", icon: "star", summary: "星标, 急, 24 小时内到期与已逾期", pin: true },
  { id: TODO_CHIPS_VIEW, slot: "chat.message", view: TODO_CHIPS_VIEW, title: "消息生出的待办", icon: "list-checks", summary: "挂在生出它的那条消息下面" },
];
// 清单 v2 的数据声明; 迁移旧快照时补上, 与 plugins/hengxin666.todo/plugin.json 一致 (单测校验)
export const TODO_V2: PluginExtras = {
  api: PLUGIN_API,
  engines: { aioa: "^2", android: ">=201", web: ">=258" },
  clients: ["android", "web"],
  optional: { [GH_SERVICE]: "^1" },
  permissions: [PERM_DATA_OWN],
  contributes: { collections: [{ id: TODO_COLL, fields: TODO_FIELDS }], commands: TODO_COMMANDS, views: TODO_VIEWS, mounts: TODO_MOUNTS, actions: TODO_ACTIONS },
  budget: { agentPoll: 0 },
};

// pdata 里的一行待办: id = <群>:<待办 id>, 更新时间用行自带的 updated
export type TodoBody = { channel: string; title: string; note?: string; state: TodoState; prio: TodoPriority; src?: number; created: number; repo?: string; issue?: number; parent?: string; gh?: TodoGh; doneAt?: number;
  area?: string; due?: number; remind?: number; alarm?: boolean; star?: boolean; every?: TodoEvery; runs?: number; lastDone?: number; prevDue?: number;
  lead?: string; leadId?: string; who?: string; link?: string; after?: string[]; bid?: string; review?: TodoReview; topic?: number };
export const todoRowId = (channel: string, id: string): string => `${channel}:${id}`;

/** pdata 行转回旧接口的 TodoItem; 墓碑或不属于该群的返回 null。 */
export function todoOf(it: PDataItem, channel?: string): TodoItem | null {
  const b = it.body as TodoBody | undefined;
  if (it.deleted || !b || (channel !== undefined && b.channel !== channel)) return null;
  const prefix = `${b.channel}:`;
  const id = it.id.startsWith(prefix) ? it.id.slice(prefix.length) : it.id;
  const { channel: _c, ...rest } = b;
  return { ...rest, id, updated: it.updated };
}

/** 写进 pdata 的待办行: 字段类型由集合声明校验, 这里再校验取值与 id 前缀。 */
export function checkTodoBody(id: string, raw: unknown): string | null {
  const b = raw as Partial<TodoBody>;
  if (typeof b.channel !== "string" || !b.channel) return "待办需要 channel";
  if (!id.startsWith(`${b.channel}:`)) return "待办 id 必须是 <群>:<待办 id>";
  if (typeof b.title !== "string" || !b.title.trim() || b.title.length > MAX_TODO_TITLE) return `title 为 1 到 ${MAX_TODO_TITLE} 字`;
  if (!(TODO_STATES as readonly unknown[]).includes(b.state)) return `state 只能是 ${TODO_STATES.join("/")}`;
  if (!(TODO_PRIORITIES as readonly unknown[]).includes(b.prio)) return "prio 只能是 1 (急) 2 (普通) 3 (以后)";
  if (b.note != null && b.note.length > MAX_TODO_NOTE) return `note 最多 ${MAX_TODO_NOTE} 字`;
  if (b.src != null && !(Number.isInteger(b.src) && b.src > 0)) return "src 必须是消息 seq";
  if (!Number.isInteger(b.created)) return "待办需要 created (毫秒时间戳)";
  if (b.repo != null && !isRepoName(b.repo)) return "repo 写成 owner/name";
  if (b.issue != null && !(Number.isInteger(b.issue) && b.issue > 0)) return "issue 必须是正整数";
  if (b.parent != null && (typeof b.parent !== "string" || !b.parent || `${b.channel}:${b.parent}` === id)) return "parent 是父待办的 id, 不能是自己";
  if (b.doneAt != null && !Number.isInteger(b.doneAt)) return "doneAt 是毫秒时间戳";
  for (const k of TODO_PLAN_KEYS) {
    const err = planError(k, b[k]);
    if (err) return err;
  }
  if (b.remind != null && b.due == null) return "remind 需要先有 due (截止时间)";
  if (b.every != null && b.due == null) return "every (周期) 需要先有 due (第一期的截止时间)";
  if (b.runs != null && !(Number.isInteger(b.runs) && b.runs >= 0)) return "runs 是非负整数";
  if (b.lastDone != null && !Number.isInteger(b.lastDone)) return "lastDone 是毫秒时间戳";
  if (b.prevDue != null && planError("due", b.prevDue)) return "prevDue 是毫秒时间戳";
  for (const k of TODO_BOARD_KEYS) {
    const err = boardError(k, b[k]);
    if (err) return err;
  }
  if (b.lead != null && !(typeof b.lead === "string" && b.lead.trim() && b.lead.length <= MAX_TODO_LEAD)) return `lead 为 1 到 ${MAX_TODO_LEAD} 字`;
  if ((b.lead == null) !== (b.leadId == null)) return "lead 与 leadId 要一起写";
  if (b.after != null) {
    const err = afterShapeError(id.slice(b.channel.length + 1), b.after);
    if (err) return err;
  }
  if (b.bid != null && !(typeof b.bid === "string" && b.bid && b.bid.length <= MAX_BOARD_ID)) return "bid 是派活方的活 id";
  if (b.review != null && !reviewOf(b.review)) return "review 形状不对 (评审件只由服务端写)";
  if (b.topic != null && !isTopicId(b.topic)) return ERR_TODO_TOPIC;
  return null;
}

// 共享 (#204): 待办按分区共享, 资源 id 就是分区名; 不填分区的按 "开发" (关联了仓库) 或 "未分区" 归
export const TODO_SHARE_AREA = "area";
export const TODO_AREA_DEV = "开发";
export const TODO_AREA_NONE = "未分区";
export const todoAreaOf = (b: { area?: string; repo?: string } | null | undefined): string => b?.area || (b?.repo ? TODO_AREA_DEV : TODO_AREA_NONE);
