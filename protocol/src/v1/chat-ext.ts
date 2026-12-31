import { API_V1, MAX_ID_LENGTH } from "./constants";
import type { ChatMeta } from "./chat";
import type { Envelope } from "./event";
import type { FileRef } from "./files";
import { VIEW_TONES, viewSeriesOf, type ViewTone } from "./plugin-view";
import { parseCardTail, type MsgCardTail } from "./turn-layout";
import { cardRunOf, isTurnRunStep, runFieldsApply, runSettle, runStepsMerge, stepRunOf, type MsgCardRun, type MsgCardStepRun, type TurnRunStep } from "./msg-card-run";

// @ 提醒 (#131): 账号 id, "agent:<keyId>" 或 "all"; 默认档提醒被 @ 的人, 免打扰时 @ 也不提醒 (notifyOf)
export const MENTION_ALL = "all";
export const MENTION_AGENT_PREFIX = "agent:";
// 成员拿不到 keyId (#601), @ 群密钥 Agent 时用 "agentsrc:<sourceId>", 服务端发送时按本群 meta.agents 换成 "agent:<keyId>" 再存 (#1382)
export const MENTION_AGENT_SOURCE_PREFIX = "agentsrc:";
export const MAX_MENTIONS = 50;

// 合并转发 (#132): 发送时带原消息 seq, 服务端生成卡片; 详情用批量接口按 refs 取
export type BundleRequest = { from: string; seqs: number[] };
export type BundleHead = { src: string; text: string };
export type BundleInfo = { from: string; count: number; refs: number[]; head: BundleHead[] };
export const MAX_BUNDLE = 100;
export const BUNDLE_HEAD = 4;
export const BUNDLE_HEAD_TEXT = 60;
export const BUNDLE_TEXT_PREFIX = "[聊天记录]";
export const PATH_EVENTS_BY_SEQS = `${API_V1}/events/seq`;
export const QUERY_SEQS = "seqs";
// ?via=<卡片 seq>: 能读到这张卡片的人就能读它 refs 里的消息; 卡片里套的卡片用 via=外层,内层, 最多 BUNDLE_VIA_DEPTH 层
export const QUERY_VIA = "via";
export const BUNDLE_VIA_DEPTH = 2;
// &id=<事件 id> (#2143): 卡落定, 回执并卡, 撤回都是同 id 换新 seq, 旧 seq 查不到; 引用快照带 id, 按 id 兜底取当前版 (同样按读权限过滤)
export const QUERY_ID = "id";
export type EventsBySeqs = { events: Envelope[] };

// 单聊 (#133): 群名由双方账号 id 字典序拼成, 两人都是普通成员
export const DM_PREFIX = "dm:";
export const PATH_DMS = `${API_V1}/dms`;
export type DmRequest = { peer: string };
export type DmCreated = { chat: ChatMeta };
export const MAX_NOTICE_LENGTH = 500;

export function dmChannel(a: string, b: string): string {
  return a < b ? `${DM_PREFIX}${a}:${b}` : `${DM_PREFIX}${b}:${a}`;
}

/** 单聊的双方; 不是单聊返回 null。 */
export function dmPeers(channel: string): [string, string] | null {
  if (!channel.startsWith(DM_PREFIX)) return null;
  const [a, b, ...rest] = channel.slice(DM_PREFIX.length).split(":");
  return a && b && !rest.length ? [a, b] : null;
}

// 账号自己的通知群 (#200, 如子号的云 Agent 群): 只有这个账号是成员; 和别人之间的单聊一样, 不进主人的群列表与推送
export const SELF_PREFIX = "self:";
export const selfChannel = (uid: string, name: string): string => `${SELF_PREFIX}${uid}:${name}`;

/** 通知群属于哪个账号; 不是返回 null。 */
export function selfOwnerOf(channel: string): string | null {
  if (!channel.startsWith(SELF_PREFIX)) return null;
  const rest = channel.slice(SELF_PREFIX.length);
  const i = rest.indexOf(":");
  return i > 0 && i < rest.length - 1 ? rest.slice(0, i) : null;
}

const isSeq = (s: unknown): s is number => Number.isSafeInteger(s) && (s as number) > 0;

export function parseMentions(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= MAX_ID_LENGTH))].slice(0, MAX_MENTIONS);
  return out.length ? out : undefined;
}

export function parseBundle(v: unknown): BundleRequest | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { from, seqs } = v as Record<string, unknown>;
  if (typeof from !== "string" || !Array.isArray(seqs) || !seqs.length || seqs.length > MAX_BUNDLE || !seqs.every(isSeq)) return undefined;
  return { from: from.slice(0, MAX_ID_LENGTH), seqs: [...new Set(seqs)] };
}

/** ?seqs=1,2,3: 最多 MAX_BUNDLE 个正整数, 不合法返回 null。 */
export function parseSeqList(raw: string | null): number[] | null {
  const list = (raw ?? "").split(",").filter(Boolean).map(Number);
  return list.length && list.length <= MAX_BUNDLE && list.every(isSeq) ? [...new Set(list)] : null;
}

// Agent 活跃与已读 (#129): 活跃只在内存, 推帧给主人, 最多每 30 分钟落库一次; 已读只推给本人的设备
export type AgentActiveFrame = { t: "agent_active"; channel: string; keyId: string; active: number };
export type ChatReadFrame = { t: "chat_read"; channel: string; read: number };
export const AGENT_ACTIVE_FLUSH_MS = 30 * 60_000;

// 聚合卡片 (#685): 一张卡片按顺序装多段内容 (正文, 折叠的操作, 图片与文件, 提示), 同一个去重键原地更新;
// 只由服务端填写 (插件经 ctx.notify 的 card 给, 宿主用 parseMsgCard 校验), 通知与列表仍用 text 摘要
// done 是落定 (#2422): 这一回合不会再有回复, 不等于任务完成; 任务完成只看看板与议题的 done (切点 task.done.guard)
export const MSG_CARD_STATES = ["going", "done", "error"] as const;
export type MsgCardState = (typeof MSG_CARD_STATES)[number];
export const MSG_CARD_STEP_STATUSES = ["running", "done", "error"] as const;
// 时间 (#712): at 是这一项第一次出现在卡上的时间, upd 是之后原地改动 (步骤状态变, 占位换成文件, 组里接了新项) 的最近时间; 都由服务端 turnApply 盖, 两端只读
export type MsgCardTimes = { at?: number; upd?: number };
// 过程字段 (id / kind / detail / parent / end) 与卡上的 plan / ask 见 msg-card-run.ts
export type MsgCardStep = { name: string; status: (typeof MSG_CARD_STEP_STATUSES)[number]; summary?: string } & MsgCardTimes & MsgCardStepRun;
// url: 别处能直接打开的 http(s), 或以 "/" 开头的 Hub 地址 (两端带登录凭据取); 没有地址只画名字
// 回合卡 (#687) 另有: id 是来源里这个附件的键 (占位换成文件时按它找), file 是存进本群的文件 (两端照群图片画), wait 是还在取, caption 是紧挨在图前的一行短说明 (宫格里写在缩略图下)
export type MsgCardMedia = { kind: "image" | "file"; name?: string; url?: string; mime?: string; size?: number; id?: string; file?: FileRef; wait?: boolean; caption?: string } & MsgCardTimes;
export type MsgCardPart = (
  | { type: "markdown"; text: string; fold?: boolean }
  | { type: "steps"; steps: MsgCardStep[] }
  | { type: "media"; media: MsgCardMedia[] }
  | { type: "note"; tone: "info" | "danger"; text: string; ins?: number; by?: string; uid?: string }
) & MsgCardTimes;
// 回合卡的显示模型 (#687): 服务端每次改卡时按 turnFace 算好写进卡里, 两端只读字段画, 不再自己推
// upd 是卡上内容最近一次变的时间 (卡头 "更新于"), live 是上游此刻在做什么 (#712, 思考 / 正在执行 X), liveAt 是 live 最近一次变的时间
export type MsgCardFact = { label: string; value: string };
// conv (#2120 一): 这一回合送进的网关会话, 回合开始时盖上, 换号 / 改目标后旧卡仍回这段; 两端只给接入人出 看对话 的嵌窗
export type MsgCardConv = { grant: string; gateway: string; accountId: string; projectId?: string };
export const TURN_CONV_TITLE = "看对话";
export const TURN_CONV_STALE = "这是换号前的对话, 它现在在别的会话里干活";
export type MsgCardFace = { title: string; state: { label: string; tone: ViewTone }; series: number; at: number; end?: number; upd?: number; live?: string; liveAt?: number; src?: number; conv?: MsgCardConv; facts: MsgCardFact[] };
// 一段对话 (#861): 我发的那条 (user) 与 Agent 的每条回复 (assistant) 各一段, 带发送者与时间; 旧卡片没有 segs, 照 parts 画; 有 face 的回合卡不用它
export const MSG_CARD_ROLES = ["user", "assistant"] as const;
export type MsgCardWho = { id?: string; name: string };
export type MsgCardSeg = { id: string; role: (typeof MSG_CARD_ROLES)[number]; who?: MsgCardWho; at?: number; parts: MsgCardPart[] };
// tail (#1835): 卡尾小字, 原来单发的通知 (已回复 / 出错 / 收到补充) 续在这里
// srcs (#2350): 回合卡已接上的上游消息 id, 按到达顺序 (下标 + 1 是段号), 接回同一条不再接; 一回合的下一张卡接着上一张的
// cause (#2422): 落定原因, 只在落定 (done / error) 的卡上
export type MsgCard = { state: MsgCardState; parts: MsgCardPart[]; face?: MsgCardFace; segs?: MsgCardSeg[]; tail?: MsgCardTail[]; srcs?: string[]; cause?: TurnSettleCause } & MsgCardRun;
export const MAX_CARD_PARTS = 40;
export const MAX_CARD_SEGS = 40;
export const MAX_CARD_ITEMS = 50;
export const MAX_CARD_TEXT = 8000;
export const MAX_CARD_SHORT = 300;
export const MAX_CARD_BYTES = 64 * 1024;
export const MAX_CARD_SRCS = 200;
const CARD_URL = /^(https?:\/\/|\/(?!\/))/i;
const CARD_URL_MAX = 2000;

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const short = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_CARD_SHORT) : undefined);
const among = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);
const stamp = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
/** 读时间字段 (#712): 只留正的有限数。 */
function timesOf(o: Record<string, unknown>): MsgCardTimes {
  const at = stamp(o.at), upd = stamp(o.upd);
  return { ...(at ? { at } : {}), ...(upd ? { upd } : {}) };
}

function fileOf(v: unknown): FileRef | undefined {
  const f = obj(v);
  if (!f || typeof f.id !== "string" || !f.id || f.id.length > MAX_ID_LENGTH || typeof f.name !== "string" || typeof f.mime !== "string" || typeof f.size !== "number") return undefined;
  return { id: f.id, name: f.name.slice(0, MAX_CARD_SHORT), size: f.size, mime: f.mime.slice(0, MAX_CARD_SHORT) };
}

function faceOf(v: unknown): MsgCardFace | undefined {
  const f = obj(v);
  const st = obj(f?.state);
  if (!f || !short(f.title) || !st || !short(st.label) || typeof f.at !== "number" || typeof f.series !== "number") return undefined;
  const tone = among(VIEW_TONES, st.tone) ? st.tone : "default";
  const facts = (Array.isArray(f.facts) ? f.facts : []).slice(0, MAX_CARD_ITEMS).flatMap((x): MsgCardFact[] => {
    const o = obj(x);
    return o && short(o.label) && short(o.value) ? [{ label: short(o.label)!, value: short(o.value)! }] : [];
  });
  const upd = stamp(f.upd), liveAt = stamp(f.liveAt), src = stamp(f.src);
  const c = obj(f.conv), conv = c && short(c.grant) && short(c.gateway) && short(c.accountId) ? { grant: short(c.grant)!, gateway: short(c.gateway)!, accountId: short(c.accountId)!, ...(short(c.projectId) ? { projectId: short(c.projectId) } : {}) } : undefined;
  return { title: short(f.title)!, state: { label: short(st.label)!, tone }, series: f.series, at: f.at, ...(typeof f.end === "number" ? { end: f.end } : {}), ...(upd ? { upd } : {}), ...(short(f.live) ? { live: short(f.live) } : {}), ...(liveAt ? { liveAt } : {}), ...(src ? { src } : {}), ...(conv ? { conv } : {}), facts };
}

function cardMedia(v: unknown): MsgCardMedia | null {
  const m = obj(v);
  if (!m) return null;
  const url = typeof m.url === "string" && m.url.length <= CARD_URL_MAX && CARD_URL.test(m.url) ? m.url : undefined;
  const name = short(m.name);
  if (!url && !name && !fileOf(m.file)) return null;
  const mime = short(m.mime);
  const size = typeof m.size === "number" && Number.isFinite(m.size) && m.size >= 0 ? m.size : undefined;
  const id = short(m.id);
  const file = fileOf(m.file);
  const caption = short(m.caption);
  return { kind: m.kind === "image" ? "image" : "file", ...(name ? { name } : {}), ...(url ? { url } : {}), ...(mime ? { mime } : {}), ...(size === undefined ? {} : { size }), ...(id ? { id } : {}), ...(file ? { file } : {}), ...(m.wait === true ? { wait: true } : {}), ...(caption ? { caption } : {}), ...timesOf(m) };
}

function cardPart(v: unknown): MsgCardPart | null {
  const p = obj(v);
  const part = p && partOf(p);
  return part ? { ...part, ...timesOf(p!) } : null;
}

function partOf(p: Record<string, unknown>): MsgCardPart | null {
  if (p.type === "markdown") return typeof p.text === "string" && p.text.trim() ? { type: "markdown", text: p.text.slice(0, MAX_CARD_TEXT), ...(p.fold === true ? { fold: true } : {}) } : null;
  if (p.type === "note") {
    if (!short(p.text)) return null;
    // ins / by (#805): 主人在回合进行中的补充, 插在时间线上; ins 是那条补充消息的 seq; uid 是补充人, 卡里气泡画他的头像 (#29821)
    const by = short(p.by);
    const uid = short(p.uid);
    return { type: "note", tone: p.tone === "danger" ? "danger" : "info", text: short(p.text)!, ...(typeof p.ins === "number" && p.ins > 0 ? { ins: p.ins } : {}), ...(by ? { by } : {}), ...(uid ? { uid } : {}) };
  }
  const list = Array.isArray(p.steps) ? p.steps : Array.isArray(p.media) ? p.media : [];
  if (p.type === "steps") {
    const steps = list.slice(0, MAX_CARD_ITEMS).flatMap((raw): MsgCardStep[] => {
      const s = obj(raw);
      const name = short(s?.name);
      if (!s || !name) return [];
      const summary = short(s.summary);
      return [{ name, status: among(MSG_CARD_STEP_STATUSES, s.status) ? s.status : "done", ...(summary ? { summary } : {}), ...timesOf(s), ...stepRunOf(s) }];
    });
    return steps.length ? { type: "steps", steps } : null;
  }
  if (p.type === "media") {
    const media = list.slice(0, MAX_CARD_ITEMS).map(cardMedia).filter((m): m is MsgCardMedia => m !== null);
    return media.length ? { type: "media", media } : null;
  }
  return null;
}

const cardParts = (v: unknown[]): MsgCardPart[] => v.slice(0, MAX_CARD_PARTS).map(cardPart).filter((p): p is MsgCardPart => p !== null);

function cardSeg(v: unknown): MsgCardSeg | null {
  const s = obj(v);
  const id = short(s?.id);
  if (!s || !id || !among(MSG_CARD_ROLES, s.role) || !Array.isArray(s.parts)) return null;
  const w = obj(s.who);
  const name = short(w?.name);
  const wid = short(w?.id);
  const at = typeof s.at === "number" && Number.isFinite(s.at) ? s.at : undefined;
  return { id, role: s.role, ...(name ? { who: { ...(wid ? { id: wid } : {}), name } } : {}), ...(at === undefined ? {} : { at }), parts: cardParts(s.parts) };
}

/** 校验聚合卡片: 认不出的部件丢掉, 超长截断; 形状不对或整张超过 64KB 返回原因。 */
export function parseMsgCard(v: unknown): MsgCard | string {
  const c = obj(v);
  if (!c || !among(MSG_CARD_STATES, c.state) || !Array.isArray(c.parts)) return "card 要是 { state, parts }";
  const face = faceOf(c.face);
  const segs = Array.isArray(c.segs) ? c.segs.slice(0, MAX_CARD_SEGS).map(cardSeg).filter((x): x is MsgCardSeg => x !== null) : undefined;
  const tail = parseCardTail(c.tail);
  const srcs = Array.isArray(c.srcs) ? c.srcs.flatMap((x) => short(x) ?? []).slice(-MAX_CARD_SRCS) : [];
  const cause = isTurnSettleCause(c.cause) && c.state !== "going" ? c.cause : undefined;
  const card: MsgCard = { state: c.state, parts: cardParts(c.parts), ...(face ? { face } : {}), ...(segs?.length ? { segs } : {}), ...(tail ? { tail } : {}), ...(srcs.length ? { srcs } : {}), ...(cause ? { cause } : {}), ...cardRunOf(c) };
  return JSON.stringify(card).length > MAX_CARD_BYTES ? "card 过大 (上限 64KB)" : card;
}

// ---- 回合卡 (#687, 切点 agent.mention.reply 的 core: 用它改卡): 桥接云 Agent 一个回合 = 一条消息 + 按网关原始顺序排的部件, 进行中可继续追加, 落定后定稿 ----
// 两端只画 parts 与 face, 排序, 去重, 折叠, 状态, 小事实都在这里算
export const TURN_FOLD_CHARS = 400;
// 图前一行不超过这么长的正文算这张图的说明, 连着的 "说明 + 图" 聚成一组宫格
export const TURN_CAPTION_CHARS = 40;
export const TURN_LIVE = "还在继续, 新内容会接在下面";
// 落定写 "已停下" 不写 "已完成" (#2422): 回合停了只说明 Agent 不再说话, 活干没干完看看板 / 议题的待验收与已完成
export const TURN_STATE_LABEL: Record<MsgCardState, string> = { going: "工作中", done: "已停下", error: "出错" };
// 落定原因 (#2422): 盯梢据哪条判定这一回合不会再有回复; final 网关说完了, user 来了下一条用户消息, idle2m 不报状态的网关安静 CTX_BRIDGE_IDLE_MS,
// quiet30m 安静 CTX_BRIDGE_QUIET_MS, quiet6h 逐条回调的网关安静 CTX_BRIDGE_PUSH_QUIET_MS, lost 网关会话丢了; 后四种是猜的, 卡头与回执都写出来
export const TURN_SETTLE_CAUSES = ["final", "user", "idle2m", "quiet30m", "quiet6h", "lost"] as const;
export type TurnSettleCause = (typeof TURN_SETTLE_CAUSES)[number];
export const TURN_SETTLE_CAUSE_LABEL: Record<TurnSettleCause, string> = { final: "网关说已结束", user: "来了下一条消息", idle2m: "安静 2 分钟", quiet30m: "安静 30 分钟", quiet6h: "安静 6 小时", lost: "网关会话丢了" };
export const isTurnSettleCause = (v: unknown): v is TurnSettleCause => typeof v === "string" && (TURN_SETTLE_CAUSES as readonly string[]).includes(v);
/** 盯梢这一轮能不能落定, 能就给落定原因: 判据与先后是下一条用户消息, 会话丢了, final, 不报状态安静到时, 安静到顶 (quiet 由调用方按时长给)。 */
export const turnSettleCause = (r: { user?: boolean; lost?: boolean }, fin: boolean, idle: boolean, quiet: TurnSettleCause | undefined): TurnSettleCause | undefined =>
  r.user ? "user" : r.lost ? "lost" : fin ? "final" : idle ? "idle2m" : quiet;
// 兜底收口 (#2403): 一直写着工作中却没人再落定的卡 (回合早已结束或盯梢丢了), 安静过掉线时限后按掉线落成 error 并带这句, 卡头写掉线不写出错, 也不写已完成
export const TURN_OFFLINE_LABEL = "掉线";
export const TURN_OFFLINE_NOTE = `${TURN_OFFLINE_LABEL}: 超过 31 分钟没有动静, 这一回合没等到结束, 按掉线收口 (不算完成)`;
/** 卡是按掉线收口的 (#2403): 出错且最后一段是掉线那句。 */
export const turnOffline = (card: Pick<MsgCard, "state" | "parts">): boolean => {
  const last = card.parts.at(-1);
  return card.state === "error" && last?.type === "note" && last.text.startsWith(`${TURN_OFFLINE_LABEL}: `);
};
const TURN_STATE_TONE: Record<MsgCardState, ViewTone> = { going: "primary", done: "default", error: "danger" };
/** 卡头状态字: 掉线写掉线, 落定带原因写 "已停下 · 安静 2 分钟"。 */
export const turnStateText = (card: Pick<MsgCard, "state" | "parts" | "cause">): string =>
  turnOffline(card) ? TURN_OFFLINE_LABEL : `${TURN_STATE_LABEL[card.state]}${card.cause && card.state !== "going" ? ` · ${TURN_SETTLE_CAUSE_LABEL[card.cause]}` : ""}`;

// 上游此刻在做什么 (#712) 最多这么长; 落定后不再显示
export const TURN_LIVE_MAX = 120;
/** 改卡的一步: append 按来源顺序接部件 (附件按 id 去重; ids 是这些部件来自的上游消息, 都接过的整步不接, #2350), media 把占位换成存好的文件 (没 file 表示取不到), live 写上游此刻在做什么 (空串回到默认一句), settle 落定。 */
export type TurnStep = { op: "append"; parts: MsgCardPart[]; ids?: string[] } | { op: "insert"; seq: number; by: string; uid?: string; text: string; at: number; hold?: boolean } | { op: "media"; id: string; file?: FileRef } | { op: "live"; text: string } | { op: "settle"; state: MsgCardState; note?: string; cause?: TurnSettleCause };
/** 卡头: 标题 (这回合回的是哪句), 谁 (色条按它), 开始时间; src 是发起这回合的那条 @ 的 seq (#712, 两端按它取完整执行记录)。 */
export type TurnHead = { title: string; who: string; at: number; src?: number; conv?: MsgCardConv };

const mediaIds = (parts: MsgCardPart[]): Set<string> => new Set(parts.flatMap((p) => (p.type === "media" ? p.media.flatMap((m) => (m.id ? [m.id] : [])) : [])));

function noWait(m: MsgCardMedia): MsgCardMedia {
  const out = { ...m };
  delete out.wait;
  return out;
}

const captionOf = (p: MsgCardPart | undefined): string | undefined =>
  p?.type === "markdown" && !p.fold && p.text.length <= TURN_CAPTION_CHARS && !p.text.includes("\n") ? p.text.trim() : undefined;

/** 盖时间 (#712): 部件与其中每项没有 at 的盖 now (首次出现), 已有的原样。 */
function stamped(part: MsgCardPart, now: number): MsgCardPart {
  const at = part.at ?? now;
  if (part.type === "steps") return { ...part, at, steps: part.steps.map((s) => ({ ...s, at: s.at ?? now })) };
  if (part.type === "media") return { ...part, at, media: part.media.map((m) => ({ ...m, at: m.at ?? now })) };
  return { ...part, at };
}

/** 接一个部件; from 是这一步开始时的部件数: 同一步 (同一条回复) 里图前紧挨的一行短正文收成这张图的说明, "说明, 图, 说明, 图" 就连成一组; 并进上一组时那组记 upd。 */
function pushPart(parts: MsgCardPart[], part: MsgCardPart, from = parts.length, now = 0): void {
  const head = part.type === "media" ? part.media[0] : undefined;
  const caption = head?.kind === "image" && !head.caption && parts.length > from ? captionOf(parts[parts.length - 1]) : undefined;
  if (caption && part.type === "media") {
    parts.pop();
    part = { ...part, media: [{ ...part.media[0]!, caption }, ...part.media.slice(1)] };
  }
  const last = parts[parts.length - 1];
  if (last?.type === "steps" && part.type === "steps") Object.assign(last, { steps: [...last.steps, ...part.steps], ...(now ? { upd: now } : {}) });
  else if (last?.type === "media" && part.type === "media") Object.assign(last, { media: [...last.media, ...part.media], ...(now ? { upd: now } : {}) });
  else parts.push(part);
}

/** 长正文切成每段不超过 MAX_CARD_TEXT, 超过 TURN_FOLD_CHARS 的默认折叠。 */
function textParts(text: string): MsgCardPart[] {
  const out: MsgCardPart[] = [];
  for (let i = 0; i < text.length; i += MAX_CARD_TEXT) {
    const t = text.slice(i, i + MAX_CARD_TEXT);
    out.push({ type: "markdown", text: t, ...(t.length > TURN_FOLD_CHARS ? { fold: true } : {}) });
  }
  return out;
}

const TOOK_UNITS: [number, string][] = [[3_600_000, "小时"], [60_000, "分"], [1000, "秒"]];
/** 用时: "2 分 39 秒", 不到 1 秒写 "1 秒"。 */
export function turnTook(ms: number): string {
  let rest = Math.max(1000, ms);
  const out: string[] = [];
  for (const [unit, name] of TOOK_UNITS) {
    const n = Math.floor(rest / unit);
    if (n || out.length) out.push(`${n} ${name}`);
    rest -= n * unit;
    if (out.length === 2) break;
  }
  return out.filter((x) => !x.startsWith("0 ")).join(" ");
}

// 卡上的时间 (#712): 卡头 "更新于 <时间>", 每段左上角一个淡色时间; 1 分钟内写刚刚, 1 小时内写几分钟前, 再久由两端按本地时区写 HH:mm (同消息时间)
export const TURN_UPDATED = "更新于";
export const TURN_JUST = "刚刚";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 相对时间: 1 分钟内 "刚刚", 1 小时内 "N 分钟前"; 更久返回空串, 调用方写钟点。 */
export function turnAgo(at: number, now: number): string {
  const d = Math.max(0, now - at);
  return d < MINUTE ? TURN_JUST : d < HOUR ? `${Math.floor(d / MINUTE)} 分钟前` : "";
}
/** 写不写 "更新 X": 改动与出现不在同一分钟才写 (同一分钟里的 "更新" 是噪音); 两端每段左上角的时间都按它。 */
export const turnEdited = (t: MsgCardTimes): boolean => !!t.at && !!t.upd && Math.floor(t.upd / MINUTE) !== Math.floor(t.at / MINUTE);
/** 一项的时间: 改过的取 upd, 否则 at。 */
export const turnStamp = (t: MsgCardTimes): number | undefined => t.upd ?? t.at;

/** 卡的显示模型: 状态词与语气, 色条, 进行中一行, 小事实 (几段文字, 几张图, 几个文件, 几步操作, 落定后的用时)。 */
export type TurnLive = { upd?: number; live?: string; liveAt?: number };
export function turnFace(card: MsgCard, head: TurnHead, end?: number, t: TurnLive = {}): MsgCardFace {
  let text = 0, image = 0, file = 0, step = 0;
  for (const p of card.parts) {
    if (p.type === "markdown") text++;
    else if (p.type === "steps") step += p.steps.length;
    else if (p.type === "media") for (const m of p.media) m.kind === "image" ? image++ : file++;
  }
  const facts: MsgCardFact[] = [
    ...(text ? [{ label: "文字", value: `${text} 段` }] : []),
    ...(image ? [{ label: "图片", value: `${image} 张` }] : []),
    ...(file ? [{ label: "文件", value: `${file} 个` }] : []),
    ...(step ? [{ label: "操作", value: `${step} 步` }] : []),
    ...(end !== undefined ? [{ label: "用时", value: turnTook(end - head.at) }] : []),
  ];
  return { title: head.title.slice(0, MAX_CARD_SHORT), state: { label: turnStateText(card), tone: TURN_STATE_TONE[card.state] }, series: viewSeriesOf(head.who), at: head.at, ...(end !== undefined ? { end } : {}), ...(t.upd ? { upd: t.upd } : {}), ...(card.state === "going" ? { live: t.live || TURN_LIVE, ...(t.live && t.liveAt ? { liveAt: t.liveAt } : {}) } : {}), ...(head.src ? { src: head.src } : {}), ...(head.conv ? { conv: head.conv } : {}), facts };
}

/** 这一步接的上游消息都已在卡上 (#2350 按上游消息 id 去重): 调用方不写库也不推帧。 */
export const turnDup = (prev: MsgCard | null, step: TurnStep): boolean => step.op === "append" && !!step.ids?.length && !!prev?.srcs && step.ids.every((id) => prev.srcs!.includes(id));

/** 上游消息 id 在这一回合是第几段 (#2350, 1 起); 卡上没有为 0。 */
export const turnSegNo = (card: MsgCard | null, id: string): number => (card?.srcs?.indexOf(id) ?? -1) + 1;

/** 一回合另起下一张卡时接着上一张的 srcs (段号连续, 去重跨张); 上一张没有时为 null (空卡)。 */
export const turnCarry = (prev: MsgCard | null): MsgCard | null => (prev?.srcs?.length ? { state: "going", parts: [], srcs: prev.srcs } : null);

/** 回合卡走一步 (纯函数, 不改入参): 没有卡时从空卡开始; 落定后再 append 也照接 (迟到的回复), 已完成不回退, 出错的回到进行中。 */
export function turnApply(prev: MsgCard | null, step: TurnStep, head: TurnHead, now: number): MsgCard {
  const parts: MsgCardPart[] = (prev?.parts ?? []).map((p) => (p.type === "media" ? { ...p, media: p.media.map((m) => ({ ...m })) } : p.type === "steps" ? { ...p, steps: [...p.steps] } : { ...p }));
  let state: MsgCardState = prev?.state ?? "going";
  let end = prev?.face?.end;
  const at = prev?.face?.at ?? head.at;
  // 内容变了才记 upd (#712); live 只改 live 与 liveAt
  const live: TurnLive = { ...(prev?.face?.upd ? { upd: prev.face.upd } : {}), ...(prev?.face?.live && prev.face.live !== TURN_LIVE ? { live: prev.face.live, ...(prev.face.liveAt ? { liveAt: prev.face.liveAt } : {}) } : {}) };
  let srcs = prev?.srcs;
  let cause = prev?.cause;
  if (turnDup(prev, step)) return { ...prev!, parts };
  if (step.op === "append") {
    if (step.ids?.length) srcs = [...(srcs ?? []), ...step.ids.filter((id) => !srcs?.includes(id))].slice(-MAX_CARD_SRCS);
    const seen = mediaIds(parts);
    const from = parts.length;
    for (const p of step.parts) {
      if (p.type === "markdown") textParts(p.text).forEach((x) => pushPart(parts, stamped(x, now), parts.length, now));
      else if (p.type === "media") {
        const fresh = p.media.filter((m) => (m.id ? !seen.has(m.id) && !!seen.add(m.id) : true));
        if (fresh.length) pushPart(parts, stamped({ type: "media", media: fresh }, now), from, now);
      } else if (p.type === "steps") {
        const rest = runStepsMerge(parts, p.steps, now);
        if (rest.length) pushPart(parts, stamped({ ...p, steps: rest }, now), parts.length, now);
      } else pushPart(parts, stamped(p, now), parts.length, now);
    }
    if (step.parts.length) live.upd = now;
    // 判了出错之后上游真回了 (#790): 回合没完, 卡回到进行中, 由盯梢再定稿; 已完成的不回退
    if (step.parts.length && state === "error") [state, end] = ["going", undefined];
  } else if (step.op === "insert") {
    // 补充插在时间线上 (#805): 同一条补充只插一次; 已落定的回合因补充接着做, 回到进行中
    if (!parts.some((p) => p.type === "note" && p.ins === step.seq)) {
      parts.push({ type: "note", tone: "info", text: step.text.replace(/\s+/g, " ").trim().slice(0, MAX_CARD_SHORT), ins: step.seq, by: step.by.slice(0, MAX_CARD_SHORT), ...(step.uid ? { uid: step.uid.slice(0, MAX_CARD_SHORT) } : {}), at: step.at });
      live.upd = now;
      // hold (#2403): 在忙时拦下没转发的催促只是记在时间线上, 回合没有因它接着做, 已落定的卡不回到进行中 (否则没人再落定它)
      if (state !== "going" && !step.hold) [state, end] = ["going", undefined];
    }
  } else if (step.op === "media") {
    for (const p of parts)
      if (p.type === "media" && p.media.some((m) => m.id === step.id)) {
        p.upd = now;
        p.media = p.media.map((m) => {
          if (m.id !== step.id) return m;
          const rest = noWait(m);
          return { ...(step.file ? { ...rest, file: step.file, mime: step.file.mime, size: step.file.size } : rest), upd: now };
        });
        live.upd = now;
      }
  } else if (step.op === "live") {
    const text = step.text.replace(/\s+/g, " ").trim().slice(0, TURN_LIVE_MAX);
    if (text !== (live.live ?? "")) {
      delete live.live;
      delete live.liveAt;
      if (text) Object.assign(live, { live: text, liveAt: now });
    }
  } else if (isTurnRunStep(step)) {
    // 过程更新 (#687 续): 步骤按 id 增改, 计划与等批准整份换; 只改内容不改状态
    if (step.op !== "steps") {
      if (runFieldsApply(run, step)) live.upd = now;
    } else {
      const rest = runStepsMerge(parts, step.steps, now);
      if (rest.length) pushPart(parts, stamped({ type: "steps", steps: rest }, now), parts.length, now);
      if (step.steps.length) live.upd = now;
    }
  } else {
    state = step.state;
    cause = step.cause;
    end = now;
    runSettle(parts, run, state, now);
    for (const p of parts) if (p.type === "media") p.media = p.media.map(noWait);
    if (step.note) parts.push({ type: "note", tone: step.state === "error" ? "danger" : "info", text: step.note.slice(0, MAX_CARD_SHORT), at: now });
    live.upd = now;
  }
  const card: MsgCard = { state, parts, ...(cause && state !== "going" ? { cause } : {}) };
  return { ...card, face: turnFace(card, { ...head, at }, end, live), ...(srcs?.length ? { srcs } : {}) };
}

/** 卡的纯文字 (通知, 会话列表, 复制, 搜索用): 正文按顺序, 附件写 "[图片] 名字"。 */
export function turnText(card: MsgCard): string {
  return card.parts
    .map((p) => (p.type === "markdown" || p.type === "note" ? p.text : p.type === "media" ? p.media.map((m) => `${m.caption ? `${m.caption} ` : ""}[${m.kind === "image" ? "图片" : "文件"}] ${m.file?.name ?? m.name ?? ""}`.trim()).join(" ") : `${p.steps.length} 步操作`))
    .filter(Boolean)
    .join("\n\n");
}

/** 卡还装得下 (JSON 不超过 MAX_CARD_BYTES, 部件不超过 MAX_CARD_PARTS); 装不下时调用方另起下一张。 */
export const turnFits = (card: MsgCard): boolean => card.parts.length <= MAX_CARD_PARTS && JSON.stringify(card).length <= MAX_CARD_BYTES;

