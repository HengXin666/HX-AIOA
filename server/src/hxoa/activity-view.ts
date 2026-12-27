import { HXOA_KIND_ADMIN, MAX_VIEW_BYTES, MAX_VIEW_LIST, VIEW_CARD_STATE, checkPluginView, ckptHuman, hxoaAgentName, laneDigest, progressStepLine, type HxoaActivity, type HxoaAgentActivity, type HxoaAttn, type HxoaAttnKind, type HxoaLink, type HxoaOp, type HxoaStepState, type PluginView, type ViewBadge, type ViewCell, type ViewCardState, type ViewNode, type ViewRailItem, type ViewRefresh, type ViewRow, type ViewTone, type UiIcon } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { HxoaDown, HXOA_OLD_CODE, seenBase, type HxoaConnRow, type HxoaSeen, type HxoaService } from "./service";
import { downFor } from "./watch";

// 活动页 (#438 初衷 "我只知道它在干活, 但是我不知道它干了哪些活, 并行在干哪些活", #1739 一眼版): 按 需要你看 / 在做 / 等你 / 已结束 分组, 一个 Agent 一行写 哪个 issue, 第几步, 此刻在干什么
const POLL_S = 5;
// 没开推送的 hxoad (老版本或登记失败) 才定时重取, 秒数也是清单 budget.viewPoll 的声明 (#1189)
export const ACTIVITY_POLL = { everySec: POLL_S };
// hxoad 心跳或令牌事件有变化时推 pdata_sync 用的集合名 (不落 pdata 表), 活动页经 refresh.data 重取
export const ACTIVITY_COLL = "activity";
const TEXT_MAX = 120;
export const ACTIVITY_EMPTY = "还没有接入 hxoa。先在 hxoa 页接入一台, 这里就能看到连上来的 Agent 在干什么。";
const NO_AGENTS = "这台 hxoa 最近 24 小时没有 Agent 活动";
const NOBODY = "现在没有在干活的 Agent";
const SEEN = "标为已看";
const FOLD = "做了哪些";
const MIN = 60_000;
// 同 hxoad 的阈值: 10 分钟没动且计划没做完算停下 (actStallAfter); 老 hxoad 没有 fate 时, 做完 30 分钟与 6 小时没动收起 (done_hide_min, idle_archive_min 默认)
const STOP_MS = 10 * MIN;
const DONE_KEEP_MS = 30 * MIN;
const IDLE_KEEP_MS = 360 * MIN;

/** 需要你看的原因 (同本机面板 model.ts 的 ATTN): event 是一次结果引起的, 标为已看后不再出现; 其余在状态持续时一直在。 */
const ATTN: Record<HxoaAttnKind, { label: string; event: boolean; tone: ViewTone }> = {
  exec_failed: { label: "命令失败", event: true, tone: "danger" },
  gate_failed: { label: "提交检查未过", event: true, tone: "danger" },
  skip_check: { label: "跳过了提交检查", event: true, tone: "warning" },
  denied: { label: "被 pstack 拒绝", event: true, tone: "danger" },
  long_exec: { label: "命令跑得太久", event: false, tone: "warning" },
  stalled: { label: "计划停住了", event: false, tone: "warning" },
};

/** 一行落在哪组; looker 是只连上读了几下没动手的连接, folded 是 hxoad 已收起的 (做完超过阈值, 久没动归档, 主人移除), 这两类只计数不列。 */
type Place = "attn" | "doing" | "waiting" | "done" | "looker" | "folded";
type Shown = Exclude<Place, "looker" | "folded">;
const GROUPS: { id: Shown; title: string; icon: UiIcon }[] = [
  { id: "attn", title: "需要你看", icon: "bell" },
  { id: "doing", title: "在做", icon: "activity" },
  { id: "waiting", title: "等你", icon: "clock" },
  { id: "done", title: "已结束", icon: "circle-check" },
];

const clip = (raw: string, n = TEXT_MAX) => {
  const s = raw.replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const clipPath = (s: string, n = TEXT_MAX) => (s.length > n ? `…${s.slice(s.length - n + 1)}` : s);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const dur = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.round(ms / 60_000)} 分钟`);

/** hxoa 的时刻换到本机时钟: 用这次回包的 now 抵消两边时差, 客户端的 "多久前" 才准。 */
const clock = (act: HxoaActivity, local: number) => {
  const skew = local - Date.parse(act.now);
  return (s: string) => Date.parse(s) + skew;
};
type Clock = ReturnType<typeof clock>;

/** 状态词 (同本机面板 status()): 在跑命令或 hxoad 说在干活 = 在做; 计划全做完 = 已结束; idle = 等待; quiet = 空闲。管理页的令牌行与刷新节奏用它。 */
export function cardState(a: HxoaAgentActivity): ViewCardState {
  if (a.current || a.state === "working") return "doing";
  if (a.plan && a.plan.steps.length > 0 && a.plan.done >= a.plan.steps.length) return "done";
  return a.state === "idle" ? "waiting" : "idle";
}

const RANK: Record<ViewCardState, number> = { doing: 3, waiting: 2, done: 1, idle: 0 };

/** 每个令牌最活跃的那个 Agent 的状态词, 管理页的令牌行拿来标。 */
export function tokenStates(act: HxoaActivity | undefined): Map<string, ViewCardState> {
  const out = new Map<string, ViewCardState>();
  for (const a of act?.agents ?? []) {
    const st = cardState(a);
    const cur = out.get(a.tok);
    if (!cur || RANK[st] > RANK[cur]) out.set(a.tok, st);
  }
  return out;
}

/** 还开着且没看过的原因: event 类在上次 "标为已看" 之前的不算。 */
export const openAttn = (a: HxoaAgentActivity, s?: HxoaSeen): HxoaAttn[] => {
  const ack = seenBase(a, s).ack;
  return a.attention.filter((x) => !ATTN[x.kind].event || Date.parse(x.at) > ack);
};

/** 挡住它的原因: 持续类一直算; 事件类 (失败, 被拒) 只在之后它没再动过时算, 它自己接着干了就不用你看。 */
const RECOVER_MS = MIN;
export const blocking = (a: HxoaAgentActivity, s?: HxoaSeen): HxoaAttn[] => openAttn(a, s).filter((x) => x.kind !== "stalled" && (!ATTN[x.kind].event || Date.parse(a.last) - Date.parse(x.at) < RECOVER_MS));

/** 动过手: 有计划, 检查点, 写入, 正在跑或跑过命令; 只连上读几下的不算。 */
const worked = (a: HxoaAgentActivity) => Boolean(a.current || a.plan || a.ckpts || a.writes || a.recent.some((r) => r.op === "exec" || r.op === "run" || r.op === "ckpt"));

/** 分组: hxoad 的 fate 优先 (老 hxoad 按同样的阈值推), 再看有没有挡住它的原因, 最后看最近 10 分钟动没动。stalled 不进需要你看: 它就是 "等你"。 */
export function placeOf(a: HxoaAgentActivity, s: HxoaSeen | undefined, at: Clock, local: number): Place {
  const idle = local - at(a.last);
  const done = a.fate ? a.fate.status === "done" : cardState(a) === "done";
  const gone = a.fate ? a.fate.status === "archived" || a.fate.status === "dismissed" || (done && a.fate.hidden === true) : idle > (done ? DONE_KEEP_MS : IDLE_KEEP_MS);
  if (gone) return "folded";
  if (done) return worked(a) ? "done" : "looker";
  if (blocking(a, s).length) return "attn";
  if (!worked(a)) return "looker";
  return a.current || a.state === "working" || idle < STOP_MS ? "doing" : "waiting";
}

/** 这个 Agent 在做的 issue: 结构化计划声明的优先, 否则最近提到的 issue, 再否则最近提到的 PR。 */
export function issueOf(a: HxoaAgentActivity): HxoaLink | { url: string; num: number; title?: string; state?: string } | null {
  const links = a.links ?? [];
  if (a.issue) {
    const num = Number(/\/(\d+)\/?$/.exec(a.issue)?.[1]);
    return links.find((l) => l.url === a.issue) ?? (Number.isInteger(num) && num > 0 ? { url: a.issue, num } : null);
  }
  return links.find((l) => l.kind === "issue") ?? links[0] ?? null;
}

const LINK_STATE: Record<string, ViewBadge> = { merged: { text: "已合入", tone: "success" }, closed: { text: "已关闭", tone: "muted" } };

/** 第几步: 同进度卡的口径 (#879 第 n/m 步 · 步骤名, 切点 workspace.progress.digest), 拆成标签与步骤名两半放进 facts; 都做完与没计划各一句。 */
function stepCell(a: HxoaAgentActivity, d: ReturnType<typeof laneDigest>): ViewCell {
  const s = d.step;
  if (s && s.total > 0) {
    if (s.done >= s.total) return ui.cell("计划", `${s.total} 步都做完了`, "success");
    const [label, name] = progressStepLine(s).split(" · ");
    return ui.cell(label!, clip(name ?? "", 60));
  }
  const ch = a.ckpt ? ckptHuman(a.ckpt.phase, a.ckpt.decision) : null;
  return ch ? ui.cell("没有计划", clip(`${ch.label}: ${ch.text}`, 60)) : ui.cell("计划", "没有");
}

/** 此刻在干什么: 需要你看写原因, 在做写正在跑或刚做的动作, 等你写停在哪 (最近的检查点或最后一个动作), 已结束写最后一句。 */
function nowText(p: Shown, a: HxoaAgentActivity, d: ReturnType<typeof laneDigest>, attn: HxoaAttn[]): { text: string; tone?: ViewTone } {
  if (p === "attn" && attn[0]) {
    const k = attn[0];
    return { text: `${ATTN[k.kind].label}: ${k.text}${attn.length > 1 ? ` (还有 ${attn.length - 1} 条)` : ""}`, tone: ATTN[k.kind].tone };
  }
  const act = d.act ? `${d.act.text}${d.act.note ? ` · ${d.act.note}` : ""}` : "";
  if (p === "doing") return a.current ? { text: act } : { text: act ? `刚${act}` : a.recent[0]?.op === "connect" ? "刚连上" : "刚开始这一步" };
  const ch = a.ckpt ? ckptHuman(a.ckpt.phase, a.ckpt.decision) : null;
  const said = ch && ch.label !== ch.text ? ch.text : "";
  if (p === "waiting") return { text: said ? `停在: ${said}` : act ? `最后${act}` : "停下了" };
  return { text: said || (a.ckpt?.result ?? "") || (act ? `最后${act}` : "做完了") };
}

/** 什么时候: 在跑写已跑多久, 停下写停了多久, 需要你看写原因多久了, 其余写多久前动过。 */
function timeCell(p: Shown, a: HxoaAgentActivity, at: Clock, attn: HxoaAttn[]): ViewCell {
  const t = (label: string, ms: number, fmt: "ago" | "span"): ViewCell => ({ label, time: ui.time(ms, fmt) });
  if (p === "attn" && attn[0]) return ATTN[attn[0].kind].event ? t("发生", at(attn[0].at), "ago") : t("已", at(attn[0].at), "span");
  if (p === "doing" && a.current) return t("已跑", at(a.current.since), "span");
  if (p === "waiting") return t("停了", at(a.last), "span");
  return t("动过", at(a.last), "ago");
}

function railItem(r: HxoaOp, i: number, at: Clock): ViewRailItem {
  const note = r.ok === false ? `失败${r.dur !== undefined ? ` ${dur(r.dur)}` : ""}` : r.dur !== undefined ? dur(r.dur) : undefined;
  return { id: r.id !== undefined ? `o${r.id}` : `r${i}`, time: ui.time(at(r.at), "clock"), label: r.act && r.act !== r.op ? `${r.op} ${r.act}` : r.op, tone: r.ok === false ? "danger" : "muted", text: clip(r.target || r.op), ...(note ? { note } : {}) };
}

/** 一次拼界面的预算: 每行展开里的操作流条数, 文件片数, 是否列计划项, 每组最多几行。 */
type Budget = { rail: number; files: number; steps: boolean; cap: number };
const LADDER: Budget[] = [
  { rail: 15, files: 20, steps: true, cap: MAX_VIEW_LIST },
  { rail: 5, files: 5, steps: true, cap: MAX_VIEW_LIST },
  { rail: 0, files: 0, steps: true, cap: MAX_VIEW_LIST },
  { rail: 0, files: 0, steps: false, cap: MAX_VIEW_LIST },
  { rail: 0, files: 0, steps: false, cap: 60 },
  { rail: 0, files: 0, steps: false, cap: 20 },
  { rail: 0, files: 0, steps: false, cap: 5 },
];

const STEP_BADGE: Record<HxoaStepState, ViewBadge> = { done: { text: "做完", tone: "success" }, current: { text: "在做", tone: "primary" }, blocked: { text: "卡住", tone: "danger" }, pending: { text: "没开始", tone: "muted" } };

/** 展开后: 计划各项 (做完的带说明), 原始操作流, 改过的文件; 回答 "干了哪些活"。 */
function detailOf(a: HxoaAgentActivity, at: Clock, b: Budget): ViewNode[] {
  const out: ViewNode[] = [];
  const plan = (a.steps ?? []).filter((s) => s.src === "plan" && s.title);
  if (b.steps && plan.length) out.push(ui.list(plan.map((s, i) => ({ id: s.id || `s${i}`, title: clip(s.title!), ...(s.note && s.note !== s.state ? { note: clip(s.note) } : {}), badges: [STEP_BADGE[s.state]], ...(s.state === "pending" ? { dim: true } : {}) }))));
  if (b.rail && a.recent.length) out.push(ui.rail(a.recent.slice(0, b.rail).map((r, i) => railItem(r, i, at))));
  const files = a.files.slice(0, b.files).map((f) => clipPath(f));
  if (files.length) out.push(ui.chips(files, { title: clip(`改过的文件${a.repos.length ? ` · ${a.repos.join(", ")}` : ""}${a.files.length > files.length ? ` · 只列 ${files.length} / ${a.files.length} 个` : ""}`), path: true }));
  return out;
}

const cardId = (conn: string, a: HxoaAgentActivity) => `${conn}:${a.id}`;
const seenAct = (conn: string, lane: string) => ui.action("seen", SEEN, { args: { conn, lane }, icon: "eye" });

/** 一个 Agent 一行: 名字 (会话名), 此刻在干什么, 小事实 (哪个 issue, 第几步 · 步骤名, 停了或动过多久), 右侧做完几步; 点开看计划项与原始操作流。 */
export function agentRow(conn: string, p: Shown, a: HxoaAgentActivity, at: Clock, s: HxoaSeen | undefined, b: Budget, mainWs: string): ViewRow {
  const d = laneDigest(a);
  const attn = p === "attn" ? blocking(a, s) : [];
  const past = p === "attn" ? [] : openAttn(a, s).filter((x) => ATTN[x.kind].event);
  const issue = issueOf(a);
  const now = nowText(p, a, d, attn);
  const st = issue?.state ? LINK_STATE[issue.state] : undefined;
  const badges: ViewBadge[] = [...(p === "doing" && (a.current || a.state === "working") ? [ui.badge("在跑", "success", true)] : []), ...(st ? [st] : []), ...[...new Set(past.map((x) => x.kind))].map((k) => ui.badge(`${ATTN[k].label}过`, "warning")), ...(a.ws && a.ws !== mainWs ? [ui.badge(clip(a.ws, 24), "muted")] : [])];
  const detail = detailOf(a, at, b);
  const step = stepCell(a, d);
  const facts = [...(issue ? [issue.title ? ui.cell(`#${issue.num}`, clip(issue.title, 40)) : ui.cell(issue.url.includes("/pull/") ? "PR" : "issue", `#${issue.num}`)] : []), step, timeCell(p, a, at, attn)];
  return {
    id: cardId(conn, a),
    title: clip(a.session && a.session !== a.agent ? `${hxoaAgentName(a)} · ${a.session}` : hxoaAgentName(a)),
    note: clip(now.text),
    facts,
    ...(d.step && d.step.total > 0 ? { value: `${Math.min(d.step.done, d.step.total)}/${d.step.total}` } : {}),
    ...(now.tone ? { tone: now.tone } : {}),
    ...(badges.length ? { badges } : {}),
    ...(issue ? { links: [{ label: `#${issue.num}`, url: issue.url }] } : {}),
    ...(attn.some((x) => ATTN[x.kind].event) || past.length ? { actions: [seenAct(conn, a.id)] } : {}),
    ...(detail.length ? { detail } : {}),
  };
}

type ConnAct = { c: HxoaConnRow; act?: HxoaActivity; err?: string; old?: boolean; down?: number; seen?: Map<string, HxoaSeen> };
type Placed = { a: HxoaAgentActivity; p: Place; t: number };

/** 一台 hxoa 的每个 Agent 落在哪组, 组内最近动过的在前。 */
function placed(x: ConnAct, local: number): Placed[] {
  const at = clock(x.act!, local);
  return x.act!.agents.map((a) => ({ a, p: placeOf(a, x.seen?.get(a.id), at, local), t: at(a.last) })).sort((p, q) => q.t - p.t);
}

/** 四组 (空组不画) 加一行收起了哪些。 */
function groups(x: ConnAct, local: number, b: Budget): ViewNode[] {
  const at = clock(x.act!, local);
  const all = placed(x, local);
  // 列出来的大多在同一个工作区, 只给不在它里面的行标工作区
  const tally = new Map<string, number>();
  for (const y of all) if (y.p !== "looker" && y.p !== "folded") tally.set(y.a.ws, (tally.get(y.a.ws) ?? 0) + 1);
  const ws = [...tally].sort((p, q) => q[1] - p[1])[0]?.[0] ?? "";
  const out: ViewNode[] = [];
  for (const g of GROUPS) {
    const xs = all.filter((y) => y.p === g.id);
    if (!xs.length) continue;
    const rows = xs.slice(0, b.cap).map((y) => agentRow(x.c.id, g.id, y.a, at, x.seen?.get(y.a.id), b, ws));
    const more = xs.length - rows.length;
    out.push(ui.group(g.title, [ui.list(rows), ...(more ? [ui.text(`还有 ${more} 个 · 界面放不下, 只列最近动过的 ${rows.length} 个`, { tone: "muted" })] : [])], { icon: g.icon, count: `${xs.length} 个` }));
  }
  const looker = all.filter((y) => y.p === "looker").length;
  const folded = all.filter((y) => y.p === "folded").length;
  if (!out.length) out.push(ui.empty(NOBODY));
  const rest = [looker && `${looker} 个连接只读了几下没动手`, folded && `${folded} 个已结束超过 30 分钟或 6 小时没动`].filter(Boolean);
  if (rest.length) out.push(ui.text(`另有 ${rest.join(", ")}, 没列出`, { tone: "muted" }));
  return out;
}

const watchAction = (c: HxoaConnRow) => ui.action("watch", c.watch ? "关闭提醒" : "开启提醒", { args: { conn: c.id, on: !c.watch }, icon: "bell" });

/** hxoa 给的个别 Agent 不合契约被丢掉时写明几个与第一条原因, 其余照常画 (#1739)。 */
function skippedNote(act: HxoaActivity): ViewNode[] {
  const s = act.skipped ?? [];
  if (!s.length) return [];
  return [ui.banner("warning", clip(s[0]!), { title: `${s.length} 个 Agent 的数据格式不对, 没画; 升级那台 hxoa 后会恢复` })];
}

/** 一台 hxoa: 断线是红色提示带断了多久, 太老是黄色提示; 连得上就是四组。multi 时套一段带名字的 section。 */
export function connBlock(x: ConnAct, local: number, multi: boolean, b: Budget = LADDER[0]!): ViewNode[] {
  const { c } = x;
  const attn = x.act ? placed(x, local).some((y) => y.p === "attn") : false;
  const acts = ui.actions([watchAction(c), ...(attn ? [ui.action("seenAll", "全部标为已看", { icon: "check" })] : []), ui.action("refresh", "刷新", { icon: "refresh-cw" })]);
  const wrap = (nodes: ViewNode[], summary?: string): ViewNode[] => (multi ? [ui.section(c.name, nodes, summary ? { summary } : {})] : nodes);
  if (x.down !== undefined) return [ui.section(c.name, [ui.banner("danger", x.err ?? "连不上", { title: `连不上, 已断开 ${downFor(local - x.down)}` }), acts], { summary: "连不上" })];
  if (x.old) return [ui.section(c.name, [ui.banner("warning", x.err ?? "", { title: "hxoa 版本太老" }), acts])];
  if (!x.act) return [ui.section(c.name, [ui.banner("danger", x.err ?? "取不到活动"), acts])];
  const doing = placed(x, local).filter((y) => y.p === "doing").length;
  const body = x.act.agents.length ? groups(x, local, b) : x.act.skipped?.length ? [] : [ui.empty(NO_AGENTS)];
  return wrap([acts, ...skippedNote(x.act), ...body], `${doing} 个在做${c.watch ? "" : " · 提醒已关"}`);
}

/** 各 Agent 的每分钟操作数按右端 (最近一分钟) 对齐相加。 */
export function sparkSum(xs: number[][]): number[] {
  const len = Math.max(0, ...xs.map((x) => x.length));
  return Array.from({ length: len }, (_, i) => sum(xs.map((x) => x[i - (len - x.length)] ?? 0)));
}

async function load(svc: HxoaService, c: HxoaConnRow, local: number, onAct?: (conn: string, act: HxoaActivity) => void): Promise<ConnAct> {
  try {
    // 上次查看存在那台 hxoad (#1442), 和活动并行取; 第一次打开记基线 (失败仍开着), 之后只有 "标为已看" 才写, 轮询不写
    const [act, first] = await Promise.all([svc.activity(c.id), svc.seen(c.id)]);
    onAct?.(c.id, act);
    svc.markUp(c.id, true);
    let seen = first;
    if (!seen.size && act.agents.length) {
      await svc.markSeen(c.id, act.agents, Date.parse(act.now), false);
      seen = await svc.seen(c.id);
    }
    return { c, act, seen };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    if (e instanceof HxoaDown) return { c, err, down: svc.markDown(c.id, local).since };
    svc.markUp(c.id, true);
    return { c, err, old: (e as { code?: string }).code === HXOA_OLD_CODE };
  }
}

/** 拼一次整页: 顶上是并行在做几个 (带每分钟操作数), 每台 hxoa 一块。 */
function compose(all: ConnAct[], local: number, b: Budget, refresh: ViewRefresh): PluginView {
  const multi = all.length > 1;
  const doing = all.flatMap((x) => (x.act ? placed(x, local).filter((y) => y.p === "doing") : []));
  return ui.view(
    all.flatMap((x) => connBlock(x, local, multi, b)),
    { refresh, kpi: [{ ...ui.cell(VIEW_CARD_STATE.doing.label, String(doing.length), doing.length ? "success" : "muted"), spark: sparkSum(all.flatMap((x) => x.act?.agents ?? []).map((a) => a.spark)) }] },
  );
}

const NODES_OVER = "节点超过";
/** 放得下: 不超过字节上限, 节点数也不超 (只认这两条, 别的错误照常交给宿主校验报出)。 */
const fits = (v: PluginView) => JSON.stringify(v).length <= MAX_VIEW_BYTES && !checkPluginView(v).some((e) => e.startsWith(NODES_OVER));

/** 整页; 有 Agent 在跑或有一台没开推送时每 5 秒重取 (只在页面可见时), 否则只跟心跳变化重取; 按预算梯子往下裁, 结果永远不超上限。 */
export async function renderActivity(svc: HxoaService, local = Date.now(), onAct?: (conn: string, act: HxoaActivity) => void, pushOn?: (conn: string) => boolean): Promise<PluginView> {
  const conns = svc.conns().filter((c) => c.kind === HXOA_KIND_ADMIN);
  if (!conns.length) return ui.view([ui.empty(ACTIVITY_EMPTY)]);
  const all = await Promise.all(conns.map((c) => load(svc, c, local, onAct)));
  // 心跳 60 秒一次, 有 Agent 在干活时仍每 5 秒重取保住实时感; 全空闲且每台都开了推送才只跟推送
  const busy = all.some((x) => (x.act?.agents ?? []).some((a) => cardState(a) === "doing"));
  const refresh: ViewRefresh = !busy && conns.every((c) => pushOn?.(c.id)) ? { data: true } : { data: true, ...ACTIVITY_POLL };
  let v = compose(all, local, LADDER[0]!, refresh);
  for (const b of LADDER.slice(1)) {
    if (fits(v)) break;
    v = compose(all, local, b, refresh);
  }
  return v;
}
