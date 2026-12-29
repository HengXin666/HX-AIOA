import { agentAdapterOf, BASE_AGENT_ADAPTER } from "./agent-adapters";
import { PICK_LEFT_MIN, PICK_USED_MAX } from "./agent-pick";
import { AGENT_KIND_CAPS, AGENT_KINDS, keyKind, productName, type AgentKind, type TokenAgentKind } from "./agent-kinds";
import TEMPLATES_FILE from "./agent-templates.json";
import { CONNECT_SPECS, connectGateway, connectRoute, type ConnectRoute } from "./connect-prompt";
import { MAX_AGENT_TASK, type AgentMode } from "./chat";
import { parseFeed, type FeedData } from "./feed";
import { DEFAULT_FEED_TAGS, parseFeedTag, type FeedTag } from "./feed-tags";
import { domainTarget, type ProjectView, type WorkspaceView } from "./projects";
import { CTX_BRIDGE_SLOTS, CTX_PERMS, CTX_PERMS_OPT_IN, CTX_TTL_MAX_DAYS, type CtxScope, type CtxScopeKind, type AgentProduct, type CloudProduct, type CtxGrantCreate, type CtxGrantTarget, type CtxMentionMode, type CtxPerm, type CtxWsItem } from "./ctx";
import type { ChatWorkspace } from "./mapping";
import { CLOUD_QUOTA_WARN, type CloudQuotaChip } from "./plugin-cloud-agent-account";

// 接入弹窗 (#586): 名称与高级设置; 两端只照这张表画, 加一项设置只动表与 connectTokenBody / connectPollBody

export const AGENT_NAME_MAX = 32;
export const AGENT_NAME_EMPTY = "名称不能为空";
export const AGENT_NAME_LONG = `名称最多 ${AGENT_NAME_MAX} 字`;
export const AGENT_NAME_TAKEN = "群里已有同名的 Agent";

/** 重名比较的键: 去首尾空白, 不分大小写; 两端与服务端都按它判重名。 */
export const agentNameKey = (name: string): string => name.trim().toLowerCase();
export function agentNameTaken(name: string, taken: Iterable<string>): boolean {
  const k = agentNameKey(name);
  for (const t of taken) if (agentNameKey(t) === k) return true;
  return false;
}

/** 名称校验: 去掉首尾空白后非空, 按字形不超过 AGENT_NAME_MAX, 不与 taken (群里已有的 Agent) 重名; 通过返回空串。 */
export function agentNameError(name: string, taken: Iterable<string> = []): string {
  const n = name.trim();
  if (!n) return AGENT_NAME_EMPTY;
  if ([...n].length > AGENT_NAME_MAX) return AGENT_NAME_LONG;
  return agentNameTaken(n, taken) ? AGENT_NAME_TAKEN : "";
}

export type RoomAgentsInput = { bots?: readonly { label: string }[]; agents?: readonly { name: string }[] };
/** 群里所有 Agent 的名字 (含别人接入的): 在读的令牌名与本群定时巡群的 Agent; 新建与改名都只在本群判重名, 同名时服务端回 AGENT_NAME_TAKEN, 默认名也只避开它们。 */
export const roomAgentNames = ({ bots = [], agents = [] }: RoomAgentsInput): string[] => [...bots.map((b) => b.label), ...agents.map((a) => a.name)];

/** 默认名的底: 点了产品用产品名 (Hark, Codex), 兜底的 其他 用种类名。 */
export const agentBaseName = (k: AgentKind, product?: AgentProduct): string => productName(k, product) || AGENT_KINDS[k].label;

/** 没被占用的默认名: 底名, 重名时加序号 (Hark 2); 按 agentNameKey 比较; 底名过长就截短, 结果不超 AGENT_NAME_MAX。 */
export function defaultAgentName(base: string, taken: Iterable<string>): string {
  const used = [...taken];
  for (let i = 1; ; i++) {
    const tail = i === 1 ? "" : ` ${i}`;
    const name = [...base.trim()].slice(0, AGENT_NAME_MAX - tail.length).join("").trimEnd() + tail;
    if (!agentNameTaken(name, used)) return name;
  }
}

export const CTX_PERM_LABEL: Record<CtxPerm, string> = { read: "读消息", listen: "被 @ 时开工", send: "发消息", dispatch: "调度网关 Agent", register: "可自助接入群", provision: "开通工作区", skills: "写共享 skill" };
export const CTX_MENTION_LABEL: Record<CtxMentionMode, string> = { self: "只有我", all: "群里所有人", list: "指定成员" };
export const AGENT_MODE_LABEL: Record<AgentMode, string> = { full: "完整接入", push: "仅推送" };
// 有效期: default 是跟随实例设置 ctxTtlDays
export const TTL_FOLLOW = "default";
const TTL_DAYS = [1, 7, 30, 90, CTX_TTL_MAX_DAYS] as const;

export type ConnectOptionId = "scope" | "perms" | "mention" | "ttl" | "mode";
/** note: 选项后面的说明 (范围的层级名与群数), 两端画成 "label · note", 摘要只用 label。 */
export type ConnectChoice = { value: string; label: string; note?: string };
/** multi: 多选且至少一项; 否则单选。initial 是默认取值。wrap: 选项带说明, 画成换行的单选标签而不是分段。 */
export type ConnectOption = { id: ConnectOptionId; label: string; multi: boolean; choices: readonly ConnectChoice[]; initial: readonly string[]; wrap?: boolean };
/** 选项在两端显示的字: 有说明时 "本项目 · 开发组 · 5 个群"。 */
export const connectChoiceText = (c: ConnectChoice): string => (c.note ? `${c.label} · ${c.note}` : c.label);
export type ConnectValues = Partial<Record<ConnectOptionId, readonly string[]>>;

const permsOption = (k: TokenAgentKind): ConnectOption => {
  const all = AGENT_KINDS[k].perms;
  return { id: "perms", label: "权限", multi: true, choices: all.map((p) => ({ value: p, label: CTX_PERM_LABEL[p] })), initial: all.filter((p) => !CTX_PERMS_OPT_IN.includes(p)) };
};
const MENTION_OPTION: ConnectOption = { id: "mention", label: "谁能 @ 它", multi: false, choices: (["self", "all"] as const).map((m) => ({ value: m, label: CTX_MENTION_LABEL[m] })), initial: ["self"] };
const TTL_OPTION: ConnectOption = { id: "ttl", label: "有效期", multi: false, choices: [{ value: TTL_FOLLOW, label: "默认" }, ...TTL_DAYS.map((d) => ({ value: String(d), label: `${d} 天` }))], initial: [TTL_FOLLOW] };
// 接入面板里定时巡群的干活方式: 面向主人的说法, 不用内部的 "完整接入"
export const CONNECT_MODE_CHOICE: Record<AgentMode, string> = { full: "读群并发言", push: "仅推送" };
const MODE_OPTION: ConnectOption = { id: "mode", label: "干活方式", multi: false, choices: (["full", "push"] as const).map((m) => ({ value: m, label: CONNECT_MODE_CHOICE[m] })), initial: ["full"] };
// 接入范围 (#723): 一次接入在所选范围的每个群都能 @; 只列这个群所在的层级, 没有上层时不出这一项
// 本议题 (#844): 只在从议题里打开时列, 且默认选它
export type ConnectScopeKind = CtxScopeKind | "topic";
export const CONNECT_SCOPE_CHOICE: Record<ConnectScopeKind, string> = { topic: "本议题", room: "本群", domain: "本域", project: "本项目", workspace: "本工作区" };
const SCOPE_KINDS: readonly ConnectScopeKind[] = ["topic", "room", "domain", "project", "workspace"];
const SCOPE_OPTION: ConnectOption = { id: "scope", label: "范围", multi: false, choices: SCOPE_KINDS.map((k) => ({ value: k, label: CONNECT_SCOPE_CHOICE[k] })), initial: ["room"] };
type ScopeLevel = Exclude<CtxScopeKind, "room">;
/** 群所在的层级 (范围 id, 带前缀) 与每层的名字, 群数; 不在任何项目里 (单聊, 未归类) 为空; topic: 从议题里打开时的那个议题 (#844)。 */
export type ConnectPlace = { domain?: `d:${string}`; project?: `j:${string}`; workspace?: `w:${string}`; names?: Partial<Record<ScopeLevel, string>>; rooms?: Partial<Record<ScopeLevel, number>>; topic?: ConnectTopic };
export type ConnectTopic = { id: number; title: string };
/** 从议题里打开接入窗口 (#844): 范围预选本议题。 */
export const connectTopicValues = (place: ConnectPlace): ConnectValues => (place.topic ? { scope: ["topic"] } : {});
type PlaceProject = Pick<ProjectView, "id" | "workspace" | "builtin" | "chats"> & Partial<Pick<ProjectView, "name" | "domains">>;
/** 从项目视图找群所在的域, 项目与工作区, 带名字与各层的群数 (按我看得到的项目视图数); 私聊项目不算。 */
export function connectPlaceOf(view: { workspaces?: readonly Pick<WorkspaceView, "id" | "name">[]; projects: readonly PlaceProject[] }, channel: string): ConnectPlace {
  for (const p of view.projects) {
    const c = p.builtin ? undefined : p.chats.find((x) => x.channel === channel);
    if (!c) continue;
    const wsRooms = view.projects.filter((x) => !x.builtin && x.workspace === p.workspace).reduce((n, x) => n + x.chats.length, 0);
    const names: Partial<Record<ScopeLevel, string>> = {};
    const ws = view.workspaces?.find((w) => w.id === p.workspace)?.name;
    if (ws) names.workspace = ws;
    if (p.name) names.project = p.name;
    const dn = c.domain ? p.domains?.find((d) => d.id === c.domain)?.name : undefined;
    if (dn) names.domain = dn;
    const rooms: Partial<Record<ScopeLevel, number>> = { project: p.chats.length, workspace: wsRooms, ...(c.domain ? { domain: p.chats.filter((x) => x.domain === c.domain).length } : {}) };
    return { project: p.id as `j:${string}`, workspace: p.workspace as `w:${string}`, ...(c.domain ? { domain: domainTarget(c.domain) as `d:${string}` } : {}), names, rooms };
  }
  return {};
}
const scopeNote = (k: ScopeLevel, place: ConnectPlace): string | undefined => {
  const n = place.rooms?.[k];
  const parts = [place.names?.[k], n ? `${n} 个群` : undefined].filter(Boolean);
  return parts.length ? parts.join(" · ") : undefined;
};
/** 选了范围后选项下面的一句 (#723 评审): 本群没有; 域与项目是普通说明, 本工作区影响面最大, warn 时画成警告条。 */
export function connectScopeHint(pick: string | undefined, place: ConnectPlace = {}): { text: string; warn: boolean } | null {
  if (pick === "topic" && place.topic) return { text: `只在议题「${place.topic.title}」里被 @ 时开工, 只读这个议题的卡和消息, 回复进这个议题; 读不到群里别的消息`, warn: false };
  if (pick !== "domain" && pick !== "project" && pick !== "workspace") return null;
  if (!place[pick]) return null;
  const n = place.rooms?.[pick];
  const name = place.names?.[pick];
  const where = `${CONNECT_SCOPE_CHOICE[pick]}${name ? `「${name}」` : ""}${n ? `的 ${n} 个群` : "里的群"}`;
  const text = `${where}都能 @ 它; 它会按需读范围内别的群 (各群群主可关, 也不会读给看不到那个群的人); 最多 ${CTX_BRIDGE_SLOTS} 个群同时干活, 其余排队`;
  return pick === "workspace" ? { text: `影响${n ? ` ${n} 个群` : "整个工作区"}: ${text}`, warn: true } : { text, warn: false };
}
/** 选的范围在这个群的位置里有才用, 否则本群。 */
export function connectScopeOf(pick: string | undefined, channel: string, place: ConnectPlace = {}): CtxScope {
  if (pick === "domain" && place.domain) return { kind: "domain", id: place.domain };
  if (pick === "project" && place.project) return { kind: "project", id: place.project };
  if (pick === "workspace" && place.workspace) return { kind: "workspace", id: place.workspace };
  if (pick === "topic" && place.topic) return { kind: "room", channel, topic: place.topic.id };
  return { kind: "room", channel };
}
const tokenOptions = (k: AgentKind): readonly ConnectOption[] => (AGENT_KIND_CAPS[k].scoped ? [SCOPE_OPTION, ...CONNECT_OPTIONS[k]] : CONNECT_OPTIONS[k]);

export const CONNECT_OPTIONS: Record<AgentKind, readonly ConnectOption[]> = {
  local: [permsOption("local"), MENTION_OPTION, TTL_OPTION],
  "cloud-user": [permsOption("cloud-user"), MENTION_OPTION, TTL_OPTION],
  "cloud-poll": [MODE_OPTION],
};
export const CONNECT_ADVANCED = "高级设置";

/** 这种 Agent 的高级设置取值: 没动过的项取默认, 不认识的值丢掉, 多选至少留一项。 */
export function connectValues(k: AgentKind, v: ConnectValues = {}): Record<ConnectOptionId, string[]> {
  const out = {} as Record<ConnectOptionId, string[]>;
  for (const o of tokenOptions(k)) {
    const ok = (v[o.id] ?? []).filter((x) => o.choices.some((c) => c.value === x));
    out[o.id] = ok.length && (o.multi || ok.length === 1) ? [...new Set(ok)] : [...o.initial];
  }
  return out;
}

/** 收起时 "高级设置" 次行的一句: 每项取值的名字, 用 · 隔开; 项随 connectOptionsOf 变。 */
export function connectSummary(k: AgentKind, v: ConnectValues = {}, product?: AgentProduct, workspace = false, place: ConnectPlace = {}): string {
  const all = connectValues(k, v);
  return connectOptionsOf(k, product, workspace, place).map((o) => `${o.label} ${all[o.id].flatMap((x) => o.choices.find((c) => c.value === x)?.label ?? []).join(" ")}`).join(" · ");
}

/** 本地 Agent 与用户触发的云 Agent 的颁发请求: 范围是这个群, 名称与高级设置随请求提交, 不带任务 (接入后在群里 @ 它派活, #779); workspace 时带上它, 不带有效期, Hark 只有读与发 (发只归档); 网关账号只给能直送的接法 (#693)。 */
export function connectTokenBody(k: TokenAgentKind, channel: string, name: string, product?: AgentProduct, v: ConnectValues = {}, workspace = false, target?: CtxGrantTarget, place: ConnectPlace = {}): CtxGrantCreate {
  const all = connectValues(k, v);
  const ws = workspace && offersWorkspace(k, "online");
  const tgt = connectGateway(connectRoute(k)) ? target : undefined;
  // 权限与谁能 @ 按产品的适配器收紧 (#1167; Hark: 手动贴只有读与归档用的发, 只有我能 @; 选了网关账号只读, 群里所有人能 @, #612 #635 #640 #672)
  const scope = adapterOfKind(k, product).grantScope({ perms: CTX_PERMS.filter((p) => all.perms.includes(p)), mention: { mode: all.mention[0] as CtxMentionMode }, target: tgt });
  const ttl = ws ? 0 : Number(all.ttl[0]);
  return {
    kind: k,
    name: name.trim(),
    scope: connectScopeOf(all.scope?.[0], channel, place),
    perms: scope.perms,
    mention: scope.mention ?? { mode: all.mention[0] as CtxMentionMode },
    ...(ttl > 0 ? { ttlDays: ttl } : {}),
    ...(product ? { product } : {}),
    ...(ws ? { workspace: true } : {}),
    ...(tgt ? { target: tgt } : {}),
  };
}

export type ConnectPollBody = { name: string; reads: string[]; mode: AgentMode; task: string; product?: CloudProduct; target?: CtxGrantTarget };
/** 定时巡群的接入请求: 可读本群, 名称, 接法与主人写的每轮任务; 选了网关账号时带上它, 服务端直送整段接入语 (#693)。 */
export function connectPollBody(channel: string, name: string, task: string, product?: CloudProduct, v: ConnectValues = {}, target?: CtxGrantTarget): ConnectPollBody {
  const all = connectValues("cloud-poll", v);
  return { name: name.trim(), reads: [channel], mode: all.mode[0] as AgentMode, task: task.trim(), ...(product ? { product } : {}), ...(target ? { target } : {}) };
}

// 同时接入工作区 (#612 P8, 设计 workspace-mapping.md 第 5 节): 群有映射时用户触发的云 Agent 多一行开关, 默认开; 两端照这几项画
export const CONNECT_WORKSPACE = "同时接入工作区";
// 开着时两把都不过期 (不开时按有效期), 这句当场说破 (#630 交互评审 r2, #723 评审后顶部不再写 "用完就失效")
export const CONNECT_WORKSPACE_NOTE = "一句话里同时给两份登录: 读本群消息, 也进映射的代码工作区; 开着时两把都不过期, 吊销一次一起收回";
export const CONNECT_WORKSPACE_OFFLINE = "工作区现在离线 (hxoad 没连上), 生成会失败; 先启动 hxoad, 或关掉「同时接入工作区」";
export const CONNECT_WORKSPACE_DEFAULT = true;
export const CONNECT_USER_NOTE = "接入后在群里 @ 它下指令";
export const CONNECT_TOPIC_NOTE = "接入后在议题里 @ 它下指令";
/** 群的工作区映射对接入窗口来说的三种样子: 没有 / 在线 / 离线; 读不到映射按没有算。 */
export type ConnectWorkspace = "none" | "online" | "offline";
export const connectWorkspaceOf = (w: ChatWorkspace | null | undefined): ConnectWorkspace => (!w?.mapping ? "none" : w.status.online ? "online" : "offline");
/** 只有用户触发的云 Agent 经映射接工作区 (本地 Agent 本来就在本机目录, 定时巡群不走外接令牌)。 */
export const offersWorkspace = (k: AgentKind, ws: ConnectWorkspace): boolean => AGENT_KIND_CAPS[k].workspace && ws !== "none";
/** 产品的适配器只管接网关账号的种类 (用户触发的云 Agent); 本地与定时巡群用 Base (#1167)。 */
const adapterOfKind = (k: AgentKind, product?: AgentProduct) => (AGENT_KIND_CAPS[k].bridged ? agentAdapterOf(product) : BASE_AGENT_ADAPTER);
/** 只在自己对话里派活的产品 (Hark): 选中后名称上方用提示条写明, 不是灰字脚注 (#630 交互评审)。 */
export const connectNoteIsLimit = (k: AgentKind, product?: AgentProduct): boolean => adapterOfKind(k, product).manual;

/** 这一格的高级设置项: 接工作区时去掉有效期 (两把都不过期); 只在自己对话里派活的产品 (Hark) 也去掉权限与谁能 @ (同服务端)。 */
export function connectOptionsOf(k: AgentKind, product?: AgentProduct, workspace = false, place: ConnectPlace = {}): readonly ConnectOption[] {
  // 接工作区: 去掉有效期; Hark 权限固定 (读与归档用的发, 不领单, #612 Hark 的边界): 接不接工作区都去掉权限与谁能 @ (#635)
  const drop: ConnectOptionId[] = [...(workspace ? (["ttl"] as const) : []), ...agentAdapterOf(product).connectDrop()];
  const base = drop.length ? CONNECT_OPTIONS[k].filter((o) => !drop.includes(o.id)) : CONNECT_OPTIONS[k];
  // 范围 (#723): 只列这个群所在的层级, 只有本群时不出
  const choices = SCOPE_OPTION.choices.flatMap((c): ConnectChoice[] => {
    if (c.value === "room") return [c];
    if (c.value === "topic") return place.topic ? [{ ...c, note: place.topic.title }] : [];
    const lv = c.value as ScopeLevel;
    if (!place[lv]) return [];
    const note = scopeNote(lv, place);
    return [note ? { ...c, note } : c];
  });
  return !AGENT_KIND_CAPS[k].scoped || choices.length < 2 ? base : [{ ...SCOPE_OPTION, choices, wrap: true, ...(place.topic ? { initial: ["topic"] } : {}) }, ...base];
}

/** 选中产品后紧跟的一句 (名称上方): Hark 等写 "在 Hark 对话里发需求, 它在那里回复" (connectNoteIsLimit, 画成提示条), 其他用户触发与本地 Agent 写在群里 @ 它 (没有任务框, #779); 定时巡群选了账号时说接入语直送。 */
// topic: 范围选了本议题 (#844), 写在议题里 @ 它
export const connectNoteOf = (k: AgentKind, product?: AgentProduct, picked = false, topic = false): string => {
  const at = topic ? CONNECT_TOPIC_NOTE : CONNECT_USER_NOTE;
  if (keyKind(k)) return picked ? CONNECT_TARGET_POLL_NOTE : "";
  return adapterOfKind(k, product).connectNote({ at, picked, targetNote: CONNECT_TARGET_NOTE, name: productName(k, product) });
};

// 接哪个账号 (#640): 主人已接入的网关里的云 Agent, 按网关分组; value 是 网关/Agent, 同名的默认选中
export const CONNECT_TARGET_PICK = "接哪个账号";
export const CONNECT_TARGET_GATEWAY = "网关";
export const CONNECT_TARGET_NONE = "先在 云 Agent 里接入网关, 就能把接入说明直接发给它";
export const CONNECT_TARGET_GO = "去接入网关";
// 选了网关账号 (#645): 主按钮写明发到哪个产品的账号, 名称默认跟账号名走 (群里重名加序号), 主人改过就不再跟
export const connectSendLabel = (product: string): string => `发送到 ${product}`;
export const CONNECT_JOINING = "正在接入";
export const connectTargetName = (t: { label: string }, room: Iterable<string>): string => defaultAgentName(t.label, room);
export const CONNECT_TARGET_NOTE = "接入说明发到这个账号的新对话, 群里交给它的事也发到那里";
export const CONNECT_TARGET_POLL_NOTE = "整段接入语发到这个账号的新对话, 它照着装好并建定时任务";
/** 候选后面的忙闲 (#640): 云端 working / unread, 没有就是空闲。 */
// 选中账号额度偏低或出错时的提醒, 照 cloudQuotaChip; 只提醒不拦
export const CONNECT_QUOTA_ERROR = "这个账号额度出错, 可能发不出去或干到一半停下; 换一个账号, 或先去云 Agent 里看看";
// 额度读不出 (取不到 / 无数据) 不当可用 (#1795, 同 dispatch auto #1495); 还在读不提醒
export const CONNECT_QUOTA_UNKNOWN = "这个账号额度读不出, 不算可用; 换一个读得到额度的账号, 或先去云 Agent 里看看";
export const connectQuotaWarn = (chip: Pick<CloudQuotaChip, "state" | "left">): string =>
  chip.state === "error" ? CONNECT_QUOTA_ERROR : chip.state === "missing" || chip.state === "empty" ? CONNECT_QUOTA_UNKNOWN : chip.state !== "ok" || chip.left === undefined || chip.left > CLOUD_QUOTA_WARN ? "" : chip.left < PICK_LEFT_MIN ? `这个账号已用 ${100 - chip.left}%, 超过 ${PICK_USED_MAX}% 不算可用, 自动派不会选它; 换一个账号, 或先去云 Agent 里看看` : `这个账号额度只剩 ${chip.left}%, 可能干到一半用完; 换一个账号, 或先去云 Agent 里看看`;
export const connectTargetStatus = (status?: string): string => (status === "working" || status === "busy" ? "工作中" : status === "unread" ? "有未读" : "空闲");
// groupName: 云 Agent 插件里账号所在的分组 (#647), 候选列表按它分段; 没分组的放最后 (CONNECT_TARGET_UNGROUPED)
export type ConnectTarget = { value: string; gateway: string; gatewayName: string; label: string; target: CtxGrantTarget; status?: string; quota?: string; accountName?: string; accountEmail?: string; groupName?: string };
export function connectTargetsOf(list: readonly { id: string; name: string; agents: readonly { id: string; name: string; accountId?: string; status?: string; quota?: string; accountName?: string; accountEmail?: string; groupName?: string }[] }[]): ConnectTarget[] {
  return list.flatMap((g) => g.agents.map((a) => ({ value: `${g.id}/${a.id}`, gateway: g.id, gatewayName: g.name, label: a.name, target: { gateway: g.id, agentId: a.id, ...(a.accountId ? { accountId: a.accountId } : {}) }, ...(a.status ? { status: a.status } : {}), ...(a.quota ? { quota: a.quota } : {}), ...(a.accountName ? { accountName: a.accountName } : {}), ...(a.accountEmail ? { accountEmail: a.accountEmail } : {}), ...(a.groupName ? { groupName: a.groupName } : {}) })));
}
export const CONNECT_TARGET_UNGROUPED = "未分组";
/** 一个网关的候选按插件分组分段 (#647): 段的先后照 order (插件里的分组顺序), 没分组的一段放最后; 没有任何分组时只有一段, 名字为空。 */
export function connectTargetSections(items: readonly ConnectTarget[], order: readonly string[] = []): { name: string; items: ConnectTarget[] }[] {
  if (!items.some((t) => t.groupName)) return [{ name: "", items: [...items] }];
  const names = [...new Set(items.map((t) => t.groupName ?? ""))].sort((a, b) => (a ? (order.includes(a) ? order.indexOf(a) : 1e6) : 2e6) - (b ? (order.includes(b) ? order.indexOf(b) : 1e6) : 2e6));
  return names.map((n) => ({ name: n || CONNECT_TARGET_UNGROUPED, items: items.filter((t) => (t.groupName ?? "") === n) }));
}
/** 跳到云 Agent 插件里这个账号 (#647), 给了对话就直达那个对话: 段是 [接入, 账号, 会话] (core/nav onNavPath)。 */
export const connectTargetPath = (t: CtxGrantTarget): string[] => [t.gateway, ...(t.accountId ? [t.accountId, ...(t.projectId ? [t.projectId] : [])] : [])];
// 自动接入后等待时的实时对话 (#647)
export const CONNECT_LIVE_TITLE = "接入对话";
export const CONNECT_LIVE_EMPTY = "接入说明已发出, 正在等 Agent 读取并登录";
export const CONNECT_LIVE_OPEN = "打开完整对话";
export const CONNECT_TARGET_MANAGE = "在云 Agent 里打开这个账号";
// 网关没送到 (#645 服务端原话的开头) 时就地给 "换 IP 再接入" (#651): 多半是账号出口 IP 被拦, 不用跑去云 Agent 里换
export const CONNECT_DELIVER_FAIL = "网关没送到";
export const CONNECT_ROTATE_RETRY = "换一个可用 IP 再接入";
export const CONNECT_ROTATING = "正在换 IP";
/** 这次失败能不能就地换 IP 重试 (#651): 选了带账号的网关目标, 且是网关没送到。 */
export const connectCanRotate = (err: string, t?: { accountId?: string }): boolean => !!t?.accountId && err.startsWith(CONNECT_DELIVER_FAIL);
// 选了网关账号后失败只留一个重试入口, 放在底部主按钮位 (#654 盲审): 网关没送到是换 IP 再接入, 别的失败是重试接入
export const CONNECT_RETRY = "重试接入";
export type ConnectRetry = "rotate" | "retry";
export const connectRetryOf = (err: string, t?: { accountId?: string }): ConnectRetry | null => (!err || !t ? null : connectCanRotate(err, t) ? "rotate" : "retry");
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** 默认选中: 只有一个候选就选它, 否则选与名字同名的; 都没有不选。 */
export const connectTargetDefault = (all: readonly ConnectTarget[], name: string): string => (all.length === 1 ? all[0]!.value : (all.find((t) => sameName(t.label, name))?.value ?? ""));

// 接工作区时颁发失败的就地说明 (P7: 建连接令牌失败 502 且外接令牌已收回, 没映射 409); 别的状态照服务端原话; 开关一律叫「同时接入工作区」
const WORKSPACE_ISSUE_ERROR: Readonly<Record<number, string>> = {
  502: "工作区服务 (hxoad) 没连上, 连接令牌没建成, 什么也没留下; 启动 hxoad 后再生成, 或关掉「同时接入工作区」",
  // 409 后两端重读映射, 没了这一行就收起, 所以不再叫人去关它
  409: "这里已经没有工作区映射 (可能刚被删), 「同时接入工作区」已收起; 直接生成只接本群, 要接工作区先在项目, 域或群的设置里建一条映射",
};
// 勾了接入工作区却有项接不上 (#926): 不整单失败, 接入窗逐项说清; 全接上不提示
export const connectWsDegraded = (items?: readonly CtxWsItem[]): boolean => !!items?.some((i) => i.state === "skipped");
export const connectWsReportText = (items: readonly CtxWsItem[]): string =>
  "工作区没全接上, Agent 已照常接入: " + items.map((i) => (i.state === "linked" ? `${i.name} 已接入` : `${i.name} 已跳过 (${i.reason ?? "原因不明"})`)).join("; ");
// 派活到接不了工作区的地方 (#926 第三片): 点名哪项, 为什么, 怎么办, 同逐项结果的 "名 已跳过 (原因)"; 话照普通 @ 转给它
export const wsDispatchBlocked = (name: string, reason: string, fix: string): string => `工作区派活没接上, 已照普通 @ 转给它: ${name} 已跳过 (${reason}); 怎么办: ${fix}`;
// 502 只认 hxoa 插件自己的 (code "hxoa"): 网关没送到 (#645, code "gateway") 等别的 502 照服务端原话, 免得被说成 hxoad 没连上 (#649); 带上服务端给的原因
const WORKSPACE_ISSUE_CODE = "hxoa";
export const workspaceIssueError = (status: number, code?: string, detail?: string): string | null => {
  if (status === 502 && code !== undefined && code !== WORKSPACE_ISSUE_CODE) return null;
  const hint = WORKSPACE_ISSUE_ERROR[status];
  return hint ? (status === 502 && detail ? `${hint}。原因: ${detail}` : hint) : null;
};

// 接入进度 (#653, 切点 ui.connect.progress): 自动接入时窗口顶部的时间线, 不当黑盒; 两端同一张表, 每步带状态, 时间与判断依据
export type ConnectStepId = "issued" | "delivered" | "replied" | "opened" | "listening";
// revoked: 颁发过但因下一步失败被服务端收回, 不算完成也不算失败 (#654 盲审: 图标与状态一致)
export type ConnectStepState = "done" | "active" | "failed" | "pending" | "revoked";
export type ConnectStep = { id: ConnectStepId; title: string; state: ConnectStepState; at?: number; basis: string };
export const CONNECT_STEP_TITLE: Readonly<Record<ConnectStepId, string>> = {
  issued: "颁发令牌",
  delivered: "经网关送达接入说明",
  replied: "Agent 回复 / 处理",
  opened: "Agent 打开接入链接",
  listening: "登录并在听",
};
export const CONNECT_STEPS: readonly ConnectStepId[] = ["issued", "delivered", "replied", "opened", "listening"];
export const CONNECT_PROGRESS_TITLE = "接入进度";
export const CONNECT_STEP_STATE_TEXT: Readonly<Record<ConnectStepState, string>> = { done: "完成", active: "进行中", failed: "失败", pending: "等待", revoked: "已收回" };
// 接入窗口账号条上的一句状态, 与进度同源 (#654 盲审: 头上不再显示与进度矛盾的 "连接中")
export const CONNECT_PROGRESS_STATUS = { failed: "接入失败", done: "已接入", active: "接入中" } as const;
// 进度要的输入: grant 是颁发回来的授权 (轮询授权读接口刷新 opened / joined / used), err 是颁发失败的原话 (网关没送到时授权已被服务端收回)
export type ConnectProgressIn = {
  grant?: { id: string; created: number; delivered?: number; opened?: number; joined?: number; used?: number; target?: CtxGrantTarget | null };
  issuing?: boolean;
  err?: string;
  // 接入对话里 Agent 发的消息时间 (毫秒), 与账号此刻的忙闲
  replies?: readonly number[];
  status?: string;
  // agent_joined 帧到达的时间 (授权还没重读到 joined 时用)
  joinedAt?: number;
};
const BUSY_STATUS = ["working", "busy"];

/** 五步的状态: 第一步没完成的是进行中 (失败的停在那一步), 之后的都是等待; 已完成的带时间与依据。 */
export function connectProgress(x: ConnectProgressIn): ConnectStep[] {
  const g = x.grant;
  const t = g?.target ?? undefined;
  const sentAt = g?.delivered ?? g?.created;
  const reply = sentAt === undefined ? undefined : (x.replies ?? []).filter((r) => r >= sentAt).sort((a, b) => a - b)[0];
  const joined = g?.joined ?? x.joinedAt;
  const raw: Record<ConnectStepId, Omit<ConnectStep, "id" | "title" | "state"> & { ok: boolean; fail?: boolean; revoked?: boolean }> = {
    issued: g ? { ok: true, at: g.created, basis: `授权 ${g.id}` } : x.err ? { ok: true, revoked: true, basis: "服务端颁发后因送达失败已收回" } : { ok: false, basis: x.issuing ? "正在颁发外接令牌" : "还没颁发" },
    delivered: g && t?.projectId ? { ok: true, ...(sentAt ? { at: sentAt } : {}), basis: `账号 ${t.accountId ?? t.agentId} · 对话 ${t.projectId}` } : x.err ? { ok: false, fail: true, basis: x.err } : { ok: false, basis: "等服务端经网关把接入说明发到所选账号的新对话" },
    replied: reply !== undefined ? { ok: true, at: reply, basis: "接入对话里出现 Agent 的新消息" } : BUSY_STATUS.includes(x.status ?? "") ? { ok: true, basis: "账号状态 工作中" } : { ok: false, basis: "等接入对话里出现 Agent 的消息, 或账号变成工作中" },
    opened: g?.opened ? { ok: true, at: g.opened, basis: "服务端记录接入链接被读取" } : { ok: false, basis: "等 Agent 读取接入链接 (服务端会记下第一次读取)" },
    listening: joined ? { ok: true, at: joined, basis: g?.used ? "令牌首次调用 (agent_joined), 最近一次在用" : "令牌首次调用 (agent_joined)" } : { ok: false, basis: "等 Agent 用令牌登录并开始收消息" },
  };
  let open = true;
  return CONNECT_STEPS.map((id) => {
    const r = raw[id];
    const state: ConnectStepState = r.revoked ? "revoked" : r.ok ? "done" : !open ? "pending" : r.fail ? "failed" : "active";
    if (!r.ok) open = false;
    return { id, title: CONNECT_STEP_TITLE[id], state, ...(r.at !== undefined ? { at: r.at } : {}), basis: r.basis };
  });
}

/** 账号条上的状态: 有一步失败是接入失败, 全部完成是已接入, 否则接入中。 */
export const connectProgressStatus = (steps: readonly ConnectStep[]): string =>
  steps.some((s) => s.state === "failed") ? CONNECT_PROGRESS_STATUS.failed : steps.every((s) => s.state === "done") ? CONNECT_PROGRESS_STATUS.done : CONNECT_PROGRESS_STATUS.active;

/** 时间线头上的一句: 正在等哪一步, 已等多久 (从上一步完成或颁发算起); 全部完成或失败时写结果。 */
export function connectProgressLine(steps: readonly ConnectStep[], now: number, since?: number): string {
  const failed = steps.find((s) => s.state === "failed");
  if (failed) return `${failed.title}失败`;
  const active = steps.find((s) => s.state === "active");
  if (!active) return "已接入";
  const prev = [...steps].reverse().find((s) => s.state === "done" && s.at !== undefined)?.at ?? since;
  return prev === undefined ? `正在等: ${active.title}` : `正在等: ${active.title} · 已等 ${waitText(now - prev)}`;
}
const waitText = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} 秒` : s < 3600 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
};

// 任务模板 (#705): 数据在 agent-templates.json (数组顺序即显示顺序), 实例设置 connectTemplates 可整份覆盖; 服务端经切点 agent.connect.templates 随本群在读下发, 两端只照它画, 不写模板文本
// 定时巡群的接法用 task + cadence (节奏拼在任务开头交给 Agent), 被 @ 干活的 (本地, 用户触发) 用 once (干一次, 不带节奏); tag 是示例条目的信息流标签 (默认四类以外时给)
export type AgentTemplate = { id: string; name: string; line: string; routes: ConnectRoute[]; task?: string; cadence?: string; once?: string; tag?: FeedTag; sample: FeedData };
export const SETTING_CONNECT_TEMPLATES = "connectTemplates";
export const AGENT_TEMPLATES_MAX = 12;
// 两端把它换成当前群名; 别的花括号占位一律拒收, 接入语里不留要手改的占位 (#693)
export const TEMPLATE_VAR_ROOM = "{群名}";
const TEMPLATE_ID = /^[a-z][a-z0-9-]{0,31}$/;
const TEMPLATE_NAME_MAX = 8;
const TEMPLATE_LINE_MAX = 60;
const TEMPLATE_CADENCE_MAX = 16;
const PLACEHOLDER = /\{[^{}\s]*\}/g;
const CONNECT_ROUTES = Object.keys(CONNECT_SPECS) as ConnectRoute[];
const TEMPLATE_ROOM_FALLBACK = "本群";
// 定时接法交给 Agent 的原话 = 节奏 + 每轮做什么; 接入语的 schedule / push 段按开头的节奏定多久跑一次
export const TEMPLATE_CADENCE_LEAD = "节奏: ";

const textOk = (v: unknown, max: number): v is string => typeof v === "string" && !!v.trim() && [...v].length <= max;
/** 被 @ 才干活的接法 (本地 Agent, 用户触发): 模板给它们一次性的 once。 */
export const templateOnce = (r: ConnectRoute): boolean => CONNECT_SPECS[r].modes.includes("listen");
/** 示例条目用的标签: 默认四类, 模板给了 tag 就加上 (同 id 以模板的为准)。 */
export const templateTags = (t: Pick<AgentTemplate, "tag">): FeedTag[] => (t.tag ? [...DEFAULT_FEED_TAGS.filter((x) => x.id !== t.tag?.id), t.tag] : DEFAULT_FEED_TAGS);

function parseText(o: Record<string, unknown>, k: "task" | "once", at: string): string | null {
  const v = o[k];
  if (!textOk(v, MAX_AGENT_TASK)) return `${at}.${k} 必填 (不超过 ${MAX_AGENT_TASK} 字)`;
  const bad = (v.match(PLACEHOLDER) ?? []).find((p) => p !== TEMPLATE_VAR_ROOM);
  return bad ? `${at}.${k} 只能用占位 ${TEMPLATE_VAR_ROOM}, 不认 ${bad}` : null;
}

function parseTemplate(r: unknown, i: number): AgentTemplate | string {
  const at = `templates[${i}]`;
  if (typeof r !== "object" || r === null || Array.isArray(r)) return `${at} 需要是对象`;
  const o = r as Record<string, unknown>;
  if (typeof o.id !== "string" || !TEMPLATE_ID.test(o.id)) return `${at}.id 需要小写字母开头, 只含 a-z 0-9 -, 最多 32 位`;
  if (!textOk(o.name, TEMPLATE_NAME_MAX)) return `${at}.name 必填 (不超过 ${TEMPLATE_NAME_MAX} 字)`;
  if (!textOk(o.line, TEMPLATE_LINE_MAX)) return `${at}.line 必填 (不超过 ${TEMPLATE_LINE_MAX} 字)`;
  if (!Array.isArray(o.routes) || !o.routes.length || !o.routes.every((x) => (CONNECT_ROUTES as unknown[]).includes(x))) return `${at}.routes 需要是 ${CONNECT_ROUTES.join(" / ")} 里的一个或几个`;
  const routes = [...new Set(o.routes as ConnectRoute[])];
  const out: AgentTemplate = { id: o.id, name: o.name.trim(), line: o.line.trim(), routes, sample: { items: [] } };
  if (routes.some((x) => !templateOnce(x))) {
    if (!textOk(o.cadence, TEMPLATE_CADENCE_MAX)) return `${at}.cadence 必填 (有定时巡群接法, 不超过 ${TEMPLATE_CADENCE_MAX} 字)`;
    const bad = parseText(o, "task", at);
    if (bad) return bad;
    out.cadence = o.cadence.trim();
    out.task = (o.task as string).trim();
  }
  if (routes.some(templateOnce)) {
    const bad = parseText(o, "once", at);
    if (bad) return `${bad} (有本地或用户触发接法)`;
    out.once = (o.once as string).trim();
  }
  if (o.tag !== undefined) {
    const tag = parseFeedTag(o.tag, `${at}.tag`);
    if (typeof tag === "string") return tag;
    out.tag = tag;
  }
  const sample = parseFeed(o.sample);
  if (typeof sample === "string") return `${at}.sample: ${sample}`;
  const tags = templateTags(out);
  const odd = sample.items.find((it) => it.kind !== undefined && !tags.some((t) => t.id === it.kind));
  if (odd) return `${at}.sample 的 kind ${odd.kind} 不在默认标签与 tag 里`;
  out.sample = sample;
  return out;
}

/** 模板清单校验 (配置文件与实例设置共用): 1 到 AGENT_TEMPLATES_MAX 个, id 不重复, 每项按接法字段齐全, sample 过 parseFeed; 通过返回规整后的清单, 否则返回原因。 */
export function parseTemplates(v: unknown): AgentTemplate[] | string {
  if (!Array.isArray(v) || !v.length || v.length > AGENT_TEMPLATES_MAX) return `需要 1 到 ${AGENT_TEMPLATES_MAX} 个模板的数组`;
  const out: AgentTemplate[] = [];
  for (let i = 0; i < v.length; i++) {
    const t = parseTemplate(v[i], i);
    if (typeof t === "string") return t;
    if (out.some((x) => x.id === t.id)) return `templates[${i}].id 重复: ${t.id}`;
    out.push(t);
  }
  return out;
}

/** 仓库自带的模板 (agent-templates.json); 文件坏了是空清单, 单测会拦。 */
export const DEFAULT_TEMPLATES: readonly AgentTemplate[] = ((t) => (typeof t === "string" ? [] : t))(parseTemplates(TEMPLATES_FILE.templates));
/** 生效的模板: 实例设置没设或不合法时用仓库自带的。 */
export const templatesOf = (setting: unknown): AgentTemplate[] => {
  const t = setting === undefined ? null : parseTemplates(setting);
  return t === null || typeof t === "string" ? [...DEFAULT_TEMPLATES] : t;
};
const kindOfRoute = (r: ConnectRoute): AgentKind => (r === "cloud-push" ? "cloud-poll" : r);
/** 这种 Agent 能用的模板, 保持清单顺序。 */
export const templatesFor = (list: readonly AgentTemplate[], kind: AgentKind): AgentTemplate[] => list.filter((t) => t.routes.some((r) => kindOfRoute(r) === kind));
/** 选中模板后这种 Agent 用的接法: 模板列的第一个属于这一种的; 定时巡群据此切干活方式 (cloud-push 是仅推送)。 */
export const templateRoute = (t: AgentTemplate, kind: AgentKind): ConnectRoute => t.routes.find((r) => kindOfRoute(r) === kind) ?? connectRoute(kind);
/** 选中模板后高级设置里的干活方式: 只有定时巡群有, 其余原样。 */
export const templateValues = (t: AgentTemplate, kind: AgentKind, v: ConnectValues = {}): ConnectValues => (keyKind(kind) ? { ...v, mode: [templateRoute(t, kind) === "cloud-push" ? "push" : "full"] } : v);
/** 填进任务框的原话: 被 @ 干活的是 once, 定时的是 "节奏: <cadence>。" + task; {群名} 换成当前群名 (没有时写 本群)。 */
export const templateTask = (t: AgentTemplate, kind: AgentKind, room = ""): string => {
  const text = templateOnce(templateRoute(t, kind)) ? (t.once ?? "") : `${TEMPLATE_CADENCE_LEAD}${t.cadence ?? ""}。${t.task ?? ""}`;
  return text.split(TEMPLATE_VAR_ROOM).join(room.trim() || TEMPLATE_ROOM_FALLBACK);
};

// 选模板时任务框的规则 (两端同): draft 是用户自己写的字, 换成模板时存下, 选回 自己写 换回
export type TemplatePick = { id: string | null; task: string; draft: string };
/** 从 s 选到 id (null = 自己写): 任务框是没改过的模板原话时不算自己写的; 改过的模板原话算, 选回 自己写 时留着。 */
export function pickTemplate(s: TemplatePick, list: readonly AgentTemplate[], id: string | null, kind: AgentKind, room = ""): TemplatePick {
  const was = list.find((t) => t.id === s.id);
  const pristine = was !== undefined && s.task === templateTask(was, kind, room);
  const next = list.find((t) => t.id === id);
  if (!next) return { id: null, task: pristine ? s.draft : s.task, draft: "" };
  return { id: next.id, task: templateTask(next, kind, room), draft: pristine ? s.draft : s.task };
}
/** 换了 Agent 种类: 任务框还是没改过的模板原话时换成新种类的 (定时带节奏, 被 @ 的是一次性的), 改过的不动。 */
export function switchTemplateKind(s: TemplatePick, list: readonly AgentTemplate[], from: AgentKind, to: AgentKind, room = ""): TemplatePick {
  const t = list.find((x) => x.id === s.id);
  return t && s.task === templateTask(t, from, room) ? { ...s, task: templateTask(t, to, room) } : s;
}
export const TEMPLATE_PICK = "任务模板";
// 模板标签的第一个: 不用模板, 任务框自己写 (默认选中)
export const TEMPLATE_NONE = "自己写";
export const TEMPLATE_SAMPLE = "示例产物 · 演示数据";
export const TEMPLATE_DRAFT_KEPT = "你原来写的已存下, 点「自己写」换回";
export const TEMPLATE_LOAD_FAIL = "任务模板没取到";
