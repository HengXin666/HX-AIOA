import { HXOA_KIND_ADMIN, MAX_VIEW_BYTES, MAX_VIEW_LIST, VIEW_CARD_STATE, VIEW_PEEK, checkPluginView, ckptHuman, hxoaAgentName, viewSeriesOf, hxoaPlanNext, type HxoaActivity, type HxoaAgentActivity, type HxoaAttn, type HxoaAttnKind, type HxoaOp, type PluginView, type ViewAttnRow, type ViewRefresh, type ViewCard, type ViewCardState, type ViewLine, type ViewNode, type ViewRailItem, type ViewTone } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { HxoaDown, HXOA_OLD_CODE, seenBase, type HxoaConnRow, type HxoaSeen, type HxoaService } from "./service";
import { downFor, STUCK_MS } from "./watch";

// 活动页 (#438, #628): 对齐 hxoa 本机面板 (web/ui/src/components/activity): 需要你看, 自上次查看以来, 按工作区分组的 Agent 卡片
const POLL_S = 5;
// 没开推送的 hxoad (老版本或登记失败) 才定时重取, 秒数也是清单 budget.viewPoll 的声明 (#1189)
export const ACTIVITY_POLL = { everySec: POLL_S };
// hxoad 心跳或令牌事件有变化时推 pdata_sync 用的集合名 (不落 pdata 表), 活动页经 refresh.data 重取
export const ACTIVITY_COLL = "activity";
const TEXT_MAX = 120;
export const ACTIVITY_EMPTY = "还没有接入 hxoa。先在 hxoa 页接入一台, 这里就能看到连上来的 Agent 在干什么。";
const NO_AGENTS = "这台 hxoa 最近 24 小时没有 Agent 活动";
// 放得下时每张卡的时间线与文件片各留这么多; 放不下按 renderActivity 的预算梯子往下裁
const TIMELINE = 15;
const FILES_SHOWN = 20;
const FOLD = "原始操作流";
const SEEN = "标为已看";
// 需要你看最多列几条: 50 个 Agent 每个 6 种原因会超出列表上限 200
const ATTN_SHOWN = 30;
// 预算梯子: 先裁操作流条数, 再裁文件片, 最后才把卡片折成 "还有 N 个 Agent"
const RAIL_STEPS = [TIMELINE, VIEW_PEEK, 3, 1, 0];
const FILE_STEPS = [FILES_SHOWN, 10, 5, 0];
const NODES_OVER = "节点超过";

/** 一次拼界面的预算: 每卡时间线与文件片条数, keep 是留下的卡片 id (null = 全留)。 */
type Budget = { rail: number; files: number; keep: Set<string> | null };
const FULL: Budget = { rail: TIMELINE, files: FILES_SHOWN, keep: null };
const kept = (b: Budget, id: string) => !b.keep || b.keep.has(id);

/** 需要你看的原因 (同本机面板 model.ts 的 ATTN): event 是一次结果引起的, 标为已看后不再出现; 其余在状态持续时一直在。 */
const ATTN: Record<HxoaAttnKind, { label: string; event: boolean; tone: ViewTone }> = {
  exec_failed: { label: "命令失败", event: true, tone: "danger" },
  gate_failed: { label: "提交检查未过", event: true, tone: "danger" },
  skip_check: { label: "跳过了提交检查", event: true, tone: "warning" },
  denied: { label: "被 pstack 拒绝", event: true, tone: "danger" },
  long_exec: { label: "命令跑得太久", event: false, tone: "warning" },
  stalled: { label: "计划停住了", event: false, tone: "warning" },
};

// 操作归类与时间线上的标签 (同本机面板 ops.ts): 先认 git 的子命令, 再按名字前缀
type OpKind = "read" | "exec" | "write" | "commit" | "ckpt" | "gate" | "other";
const KINDS: [OpKind, RegExp][] = [
  ["ckpt", /^(ckpt|checkpoint|plan)/],
  ["gate", /(gate|check|verify)/],
  ["commit", /^(commit|git|push-git|merge)/],
  ["exec", /^(exec|job|run)/],
  ["write", /^(write|push|edit|new|rm|mv|mkdir|replace|patch|put|del)/],
  ["read", /^(read|cat|ls|grep|stat|pull|lines|get|find)/],
];
const KIND: Record<OpKind, { label: string; tone: ViewTone }> = {
  read: { label: "读", tone: "muted" },
  exec: { label: "执行", tone: "primary" },
  write: { label: "写", tone: "success" },
  commit: { label: "提交", tone: "success" },
  ckpt: { label: "检查点", tone: "default" },
  gate: { label: "门禁", tone: "warning" },
  other: { label: "其他", tone: "muted" },
};
function opKind(op: string, act?: string): OpKind {
  const o = op.toLowerCase();
  if (o === "git" && act) return /^(commit|push|merge|rebase)/.test(act) ? "commit" : "read";
  return KINDS.find(([, re]) => re.test(o))?.[0] ?? "other";
}

const clip = (s: string, n = TEXT_MAX) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// 路径从头截: 文件名比上层目录有用
const clipPath = (s: string, n = TEXT_MAX) => (s.length > n ? `…${s.slice(s.length - n + 1)}` : s);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const dur = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.round(ms / 60_000)} 分钟`);

/** hxoa 的时刻换到本机时钟: 用这次回包的 now 抵消两边时差, 客户端的 "多久前" 才准。 */
const clock = (act: HxoaActivity, local: number) => {
  const skew = local - Date.parse(act.now);
  return (s: string) => Date.parse(s) + skew;
};
type Clock = ReturnType<typeof clock>;

/** 状态词 (同本机面板 status()): 在跑命令或 hxoad 说在干活 = 在做; 计划全做完 = 已结束; idle = 等待; quiet = 空闲。 */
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

/** 自上次查看以来的计数 (同本机面板 digest())。 */
export function freshOf(a: HxoaAgentActivity, s?: HxoaSeen) {
  const b = seenBase(a, s);
  return { ckpts: Math.max(0, a.ckpts - b.ckpts), fails: Math.max(0, a.fails - b.fails), writes: Math.max(0, a.writes - b.writes) };
}

/** 还开着且没看过的原因: event 类在上次 "标为已看" 之前的不算。 */
export const openAttn = (a: HxoaAgentActivity, s?: HxoaSeen): HxoaAttn[] => {
  const ack = seenBase(a, s).ack;
  return a.attention.filter((x) => !ATTN[x.kind].event || Date.parse(x.at) > ack);
};

const seenAct = (conn: string, lane: string) => ui.action("seen", SEEN, { args: { conn, lane }, icon: "eye" });

function nowLine(a: HxoaAgentActivity, at: Clock, local: number): ViewLine {
  if (a.current) {
    const since = at(a.current.since);
    // hxoad 已判 "跑太久" 时听它的; 老 hxoad 没有 attention 就按提醒的 10 分钟
    const long = a.attention.some((x) => x.kind === "long_exec") || local - since > STUCK_MS;
    return { text: clip(a.current.target || a.current.op), tone: long ? "warning" : "default", time: { ...ui.time(since, "span"), label: "已跑 " } };
  }
  const r = a.recent[0];
  if (!r) return { text: "还没有操作", tone: "muted" };
  return { label: "上一步", text: clip(`${KIND[opKind(r.op, r.act)].label} ${r.target || r.op}`), tone: "muted", time: ui.time(at(a.last), "ago") };
}

function errLine(a: HxoaAgentActivity, at: Clock): ViewLine | undefined {
  const e = a.last_err;
  if (!e) return undefined;
  const open = a.attention.some((x) => x.kind === e.kind && x.at === e.at);
  const base = { label: ATTN[e.kind].label, text: clip(e.text) };
  return open ? { ...base, tone: "danger", time: ui.time(at(e.at), "ago") } : { ...base, tone: "muted", note: "已解决" };
}

function railItem(r: HxoaOp, i: number, at: Clock, s?: HxoaSeen): ViewRailItem {
  const k = KIND[opKind(r.op, r.act)];
  const note = r.ok === false ? `失败${r.dur !== undefined ? ` ${dur(r.dur)}` : ""}` : r.dur !== undefined ? dur(r.dur) : undefined;
  return {
    id: r.id !== undefined ? `o${r.id}` : `r${i}`,
    time: ui.time(at(r.at), "clock"),
    label: r.act && r.act !== r.op ? `${r.op} ${r.act}` : k.label,
    tone: r.ok === false ? "danger" : k.tone,
    text: clip(r.target || r.op),
    ...(note ? { note } : {}),
    ...(Date.parse(r.at) > (s?.at ?? 0) ? { fresh: true } : {}),
  };
}

/** 一个 Agent 一张卡: 状态词, 新变化, 计划第几步, 检查点, 正在做或上一步, 最后错误, 小事实; 原始操作流与改过的文件收起。 */
export function agentCard(conn: string, a: HxoaAgentActivity, at: Clock, local: number, s?: HxoaSeen, b: Budget = FULL): ViewCard {
  const f = freshOf(a, s);
  const parts = [f.ckpts && `${f.ckpts} 检查点`, f.fails && `${f.fails} 失败`, f.writes && `${f.writes} 改动`].filter(Boolean);
  const next = a.plan ? hxoaPlanNext(a.plan) : null;
  const c = a.ckpt;
  // 只有状态词的检查点 (hxoa step a5 start) 不画, 阶段写中文 (#861)
  const ch = c ? ckptHuman(c.phase, c.decision) : null;
  const err = errLine(a, at);
  const unseen = parts.length > 0 || openAttn(a, s).some((x) => ATTN[x.kind].event);
  const detail: ViewNode[] = b.rail ? [ui.rail(a.recent.slice(0, b.rail).map((r, i) => railItem(r, i, at, s)), { empty: "还没有操作" })] : [];
  const files = a.files.slice(0, b.files).map((f) => clipPath(f));
  if (files.length) detail.push(ui.chips(files, { title: clip(`${a.repos.length ? `改过的文件 · ${a.repos.join(", ")}` : "改过的文件"}${b.files < FILES_SHOWN && a.files.length > files.length ? ` · 只列 ${files.length} / ${a.files.length} 个` : ""}`), path: true }));
  return {
    id: cardId(conn, a),
    ...(a.agent ? { prefix: clip(`${a.label}/`), title: clip(a.agent) } : { title: clip(a.label) }),
    state: cardState(a),
    ...(parts.length ? { fresh: ui.badge(`新 ${parts.join(" · ")}`, f.fails ? "danger" : "primary") } : {}),
    series: viewSeriesOf(a.id),
    ...(a.plan && a.plan.steps.length ? { plan: { i: a.plan.done, n: a.plan.steps.length, step: clip(next ?? "计划已全部完成", 80) } } : {}),
    ...(c && ch ? { ckpt: { label: clip(ch.label, 24), text: clip(ch.text), ...(c.result ? { note: clip(c.result, 60) } : {}), time: ui.time(at(c.at), "ago") } } : {}),
    now: nowLine(a, at, local),
    ...(err ? { err } : {}),
    facts: [{ label: "开始", time: ui.time(at(a.started), "clock") }, ui.cell("改了", `${a.files.length} 个文件`), ui.cell("操作", `${a.ops} 次`)],
    ...(unseen ? { actions: [seenAct(conn, a.id)] } : {}),
    ...(detail.length ? { fold: foldLabel(b, a), detail } : {}),
  };
}

/** 收起时的标题; 被预算裁过就写明, 不让人以为操作流只有这几条。 */
function foldLabel(b: Budget, a: HxoaAgentActivity): string {
  if (b.rail >= TIMELINE || a.recent.length <= b.rail) return FOLD;
  return b.rail ? `${FOLD} · 界面放不下, 只留最近 ${b.rail} 条` : `${FOLD} · 界面放不下, 只列改过的文件`;
}

type ConnAct = { c: HxoaConnRow; act?: HxoaActivity; err?: string; old?: boolean; down?: number; seen?: Map<string, HxoaSeen> };

/** 按工作区分组, 组的顺序是 hxoad 给的顺序 (Agent 第一次出现的先后)。 */
function groups(x: ConnAct, local: number, b: Budget): ViewNode[] {
  const act = x.act!;
  const at = clock(act, local);
  const gs: { ws: string; home: boolean; agents: HxoaAgentActivity[] }[] = [];
  for (const a of act.agents) {
    let g = gs.find((y) => y.ws === a.ws);
    if (!g) gs.push((g = { ws: a.ws, home: a.home, agents: [] }));
    g.agents.push(a);
  }
  return gs.map((g) => {
    const shown = g.agents.filter((a) => kept(b, cardId(x.c.id, a))).slice(0, MAX_VIEW_LIST);
    const hidden = g.agents.length - shown.length;
    const body: ViewNode[] = shown.length ? [ui.cards(shown.map((a) => agentCard(x.c.id, a, at, local, x.seen?.get(a.id), b)))] : [];
    if (hidden) body.push(ui.text(`还有 ${hidden} 个 Agent · 界面放不下, 先看需要你看的与在做的`, { tone: "muted" }));
    return ui.group(clip(g.ws || "未命名工作区"), body, {
      icon: g.home ? "file-text" : "folder",
      ...(g.home ? { badge: ui.badge("home 库", "muted") } : {}),
      count: `${g.agents.length} 个 Agent`,
    });
  });
}

const cardId = (conn: string, a: HxoaAgentActivity) => `${conn}:${a.id}`;

const watchAction = (c: HxoaConnRow) => ui.action("watch", c.watch ? "关闭提醒" : "开启提醒", { args: { conn: c.id, on: !c.watch }, icon: "bell" });

/** hxoa 给的个别 Agent 不合契约被丢掉时写明几个与第一条原因, 其余照常画 (#1739)。 */
function skippedNote(act: HxoaActivity): ViewNode[] {
  const s = act.skipped ?? [];
  if (!s.length) return [];
  return [ui.banner("warning", clip(s[0]!), { title: `${s.length} 个 Agent 的数据格式不对, 没画; 升级那台 hxoa 后会恢复` })];
}

/** 一台 hxoa: 断线是红色提示带断了多久, 太老是黄色提示; 连得上就是它的工作区分组。multi 时套一段带名字的 section。 */
export function connBlock(x: ConnAct, local: number, multi: boolean, b: Budget = FULL): ViewNode[] {
  const { c } = x;
  const acts = ui.actions([watchAction(c), ui.action("refresh", "刷新", { icon: "refresh-cw" })]);
  const wrap = (nodes: ViewNode[], summary?: string): ViewNode[] => (multi ? [ui.section(c.name, nodes, summary ? { summary } : {})] : nodes);
  if (x.down !== undefined) return [ui.section(c.name, [ui.banner("danger", x.err ?? "连不上", { title: `连不上, 已断开 ${downFor(local - x.down)}` }), acts], { summary: "连不上" })];
  if (x.old) return [ui.section(c.name, [ui.banner("warning", x.err ?? "", { title: "hxoa 版本太老" }), acts])];
  if (!x.act) return [ui.section(c.name, [ui.banner("danger", x.err ?? "取不到活动"), acts])];
  const agents = x.act.agents;
  const doing = agents.filter((a) => cardState(a) === "doing").length;
  const body = agents.length ? groups(x, local, b) : x.act.skipped?.length ? [] : [ui.empty(NO_AGENTS)];
  return wrap([acts, ...skippedNote(x.act), ...body], `${doing} 个在做 · ${agents.length} 个 Agent${c.watch ? "" : " · 提醒已关"}`);
}

/** 需要你看: 每台 hxoa 每个 Agent 还开着的原因, 最早的在前; 点一行把那个 Agent 标为已看。 */
function attention(all: ConnAct[], local: number, multi: boolean, b: Budget): ViewAttnRow[] {
  const rows = all.flatMap((x) => {
    if (!x.act) return [];
    const at = clock(x.act, local);
    return x.act.agents.flatMap((a) => openAttn(a, x.seen?.get(a.id)).map((k) => ({ x, a, k, t: at(k.at) })));
  });
  return rows
    .sort((p, q) => p.t - q.t)
    .map(({ x, a, k, t }) => {
      const target = cardId(x.c.id, a);
      const m = ATTN[k.kind];
      return {
        id: `${x.c.id}:${a.id}:${k.kind}`,
        who: clip(multi ? `${x.c.name} · ${hxoaAgentName(a)}` : hxoaAgentName(a)),
        what: m.label,
        text: clip(k.text),
        tone: m.tone,
        time: m.event ? ui.time(t, "ago") : { ...ui.time(t, "span"), label: "已 " },
        action: seenAct(x.c.id, a.id),
        // 同 card() 的卡片 id: 点了滚到这个 Agent 的卡片 (#637); 卡片被预算折掉就不跳
        ...(kept(b, target) ? { target } : {}),
      };
    });
}

/** 自上次查看以来: 全部 Agent 的新检查点, 失败, 文件改动, 来自几个 Agent; 没变化写 "没有新变化"。 */
function digest(all: ConnAct[]): ViewNode {
  const t = { ckpts: 0, fails: 0, writes: 0, lanes: 0 };
  for (const x of all)
    for (const a of x.act?.agents ?? []) {
      const f = freshOf(a, x.seen?.get(a.id));
      t.ckpts += f.ckpts;
      t.fails += f.fails;
      t.writes += f.writes;
      if (f.ckpts || f.fails || f.writes) t.lanes += 1;
    }
  const title = "自上次查看以来";
  if (!t.lanes) return ui.digest(title, [], { quiet: "没有新变化" });
  return ui.digest(title, [ui.cell("个检查点", String(t.ckpts)), ui.cell("次失败", String(t.fails), t.fails ? "danger" : undefined), ui.cell("个文件改动", String(t.writes))], {
    note: `来自 ${t.lanes} 个 Agent`,
    action: ui.action("seenAll", "全部标为已看", { icon: "check" }),
  });
}

/** 各 Agent 的每分钟操作数按右端 (最近一分钟) 对齐相加。 */
export function sparkSum(xs: number[][]): number[] {
  const len = Math.max(0, ...xs.map((x) => x.length));
  return Array.from({ length: len }, (_, i) => sum(xs.map((x) => x[i - (len - x.length)] ?? 0)));
}

async function load(svc: HxoaService, c: HxoaConnRow, local: number, onAct?: (conn: string, act: HxoaActivity) => void): Promise<ConnAct> {
  try {
    // 上次查看存在那台 hxoad (#1442), 和活动并行取; 第一次打开记基线 (不算新, 失败仍开着), 之后只有 "标为已看" 才写, 轮询不写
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

/** 拼一次整页; 需要你看最多列 ATTN_SHOWN 条, 多出的写进标题。 */
function compose(all: ConnAct[], local: number, b: Budget, refresh: ViewRefresh): PluginView {
  const multi = all.length > 1;
  const agents = all.flatMap((x) => x.act?.agents ?? []);
  const rows = attention(all, local, multi, b);
  const more = rows.length - ATTN_SHOWN;
  const attn = rows.length ? [ui.attention(rows.slice(0, ATTN_SHOWN), more > 0 ? `需要你看 · 只列最早的 ${ATTN_SHOWN} 条, 还有 ${more} 条` : "需要你看")] : [];
  const doing = agents.filter((a) => cardState(a) === "doing").length;
  return ui.view([...attn, ...(agents.length ? [digest(all)] : []), ...all.flatMap((x) => connBlock(x, local, multi, b))], {
    refresh,
    kpi: [{ ...ui.cell(VIEW_CARD_STATE.doing.label, String(doing), doing ? "success" : "muted"), spark: sparkSum(agents.map((a) => a.spark)) }],
  });
}

/** 放得下: 不超过字节上限, 节点数也不超 (只认这两条, 别的错误照常交给宿主校验报出)。 */
function fits(v: PluginView): boolean {
  if (JSON.stringify(v).length > MAX_VIEW_BYTES) return false;
  return !checkPluginView(v).some((e) => e.startsWith(NODES_OVER));
}

/** 卡片留哪些: 有没看的原因的在前, 再按状态 (在做, 等待, 已结束, 空闲), 同级保持 hxoad 给的顺序。 */
function ranked(all: ConnAct[]): string[] {
  const xs = all.flatMap((x) => (x.act?.agents ?? []).map((a) => ({ id: cardId(x.c.id, a), attn: openAttn(a, x.seen?.get(a.id)).length ? 1 : 0, r: RANK[cardState(a)] }))).map((x, i) => ({ ...x, i }));
  return xs.sort((p, q) => q.attn - p.attn || q.r - p.r || p.i - q.i).map((x) => x.id);
}

/** 按预算梯子拼: 先裁操作流, 再裁文件片, 最后二分找最多能留几张卡; 结果永远不超上限。 */
function fitActivity(all: ConnAct[], local: number, refresh: ViewRefresh): PluginView {
  for (const rail of RAIL_STEPS) {
    const v = compose(all, local, { ...FULL, rail }, refresh);
    if (fits(v)) return v;
  }
  for (const files of FILE_STEPS.slice(1)) {
    const v = compose(all, local, { rail: 0, files, keep: null }, refresh);
    if (fits(v)) return v;
  }
  const order = ranked(all);
  const at = (n: number) => compose(all, local, { rail: 0, files: 0, keep: new Set(order.slice(0, n)) }, refresh);
  let lo = 0;
  let hi = order.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(at(mid))) lo = mid;
    else hi = mid - 1;
  }
  return at(lo);
}

/** 整页: 需要你看, 自上次查看以来, 每台 hxoa 的工作区分组; 有 Agent 在干活或有一台没开推送时每 5 秒重取 (只在页面可见时), 否则只跟心跳变化重取。 */
export async function renderActivity(svc: HxoaService, local = Date.now(), onAct?: (conn: string, act: HxoaActivity) => void, pushOn?: (conn: string) => boolean): Promise<PluginView> {
  const conns = svc.conns().filter((c) => c.kind === HXOA_KIND_ADMIN);
  if (!conns.length) return ui.view([ui.empty(ACTIVITY_EMPTY)]);
  const all = await Promise.all(conns.map((c) => load(svc, c, local, onAct)));
  // 心跳 60 秒一次, 有 Agent 在干活时仍每 5 秒重取保住实时感; 全空闲且每台都开了推送才只跟推送
  const busy = all.some((x) => (x.act?.agents ?? []).some((a) => cardState(a) === "doing"));
  const refresh: ViewRefresh = !busy && conns.every((c) => pushOn?.(c.id)) ? { data: true } : { data: true, ...ACTIVITY_POLL };
  return fitActivity(all, local, refresh);
}
