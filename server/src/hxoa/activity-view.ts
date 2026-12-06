import { HXOA_KIND_ADMIN, hxoaAgentName, hxoaPlanNext, type HxoaActivity, type HxoaAgentActivity, type HxoaAgentState, type HxoaOp, type PluginView, type ViewBadge, type ViewCell, type ViewNode, type ViewRow, type ViewTone } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { HxoaDown, HXOA_OLD_CODE, type HxoaConnRow, type HxoaService } from "./service";
import { downFor, STUCK_MS } from "./watch";

// 活动页 (#438): 每台 hxoa 一段, 每个 Agent (令牌 + 子 Agent 名) 一行; 顶上一排数字看并行几个在干活
const POLL_S = 5;
const MIN_MS = 60_000;
const TIMELINE = 15;
const FILES_SHOWN = 20;
const TEXT_MAX = 120;
const STATE: Record<HxoaAgentState, { text: string; tone: ViewTone }> = {
  working: { text: "干活中", tone: "success" },
  idle: { text: "空闲", tone: "primary" },
  quiet: { text: "静默", tone: "muted" },
};
export const ACTIVITY_EMPTY = "还没有接入 hxoa。先在 hxoa 页接入一台, 这里就能看到连上来的 Agent 在干什么。";
const NO_AGENTS = "这台 hxoa 最近 24 小时没有 Agent 活动";

const clip = (s: string, n = TEXT_MAX) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const dur = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < MIN_MS ? `${(ms / 1000).toFixed(1)} 秒` : `${Math.round(ms / MIN_MS)} 分钟`);

/** hxoa 的时刻换到本机时钟: 用这次回包的 now 抵消两边时差, 客户端的 "多久前" 才准。 */
const clock = (act: HxoaActivity, local: number) => {
  const skew = local - Date.parse(act.now);
  return (s: string) => Date.parse(s) + skew;
};
type Clock = ReturnType<typeof clock>;

/** 正在做什么: 跑着的命令 > 计划的下一步 > 最近的检查点 > 最近一条操作。 */
function doing(a: HxoaAgentActivity): string {
  if (a.current) return `正在跑 ${a.current.target}`;
  const next = a.plan ? hxoaPlanNext(a.plan) : null;
  if (next && a.state !== "quiet") return `下一步 ${next}`;
  if (a.ckpt) return `${a.ckpt.phase}: ${a.ckpt.decision}`;
  const r = a.recent[0];
  return r ? `${r.op} ${r.target}` : "还没有操作";
}

function facts(a: HxoaAgentActivity, at: Clock): ViewCell[] {
  const cells: ViewCell[] = [a.current ? { label: "开始于", time: ui.time(at(a.current.since), "ago"), tone: "success" } : { label: "最后", time: ui.time(at(a.last), "ago") }];
  if (a.plan) cells.push(ui.cell("计划", `${a.plan.done} / ${a.plan.steps.length}`, a.plan.done >= a.plan.steps.length ? "success" : "default"));
  if (a.ckpt) cells.push(ui.cell("检查点", clip(a.ckpt.phase, 24)));
  if (a.files.length) cells.push(ui.cell("改动", `${a.files.length} 个文件`));
  cells.push(ui.cell("30 分钟", `${sum(a.spark)} 次`));
  return cells;
}

function badges(a: HxoaAgentActivity, at: Clock, local: number): ViewBadge[] {
  // 状态已在右侧的值里; 干活中的再给一个跳动的标签, 一眼看出并行的是哪几个
  const out: ViewBadge[] = a.state === "working" ? [ui.badge(a.current ? "跑命令" : "在操作", "success", true)] : [];
  if (a.current && local - at(a.current.since) > STUCK_MS) out.push(ui.badge(`命令已跑 ${Math.floor((local - at(a.current.since)) / MIN_MS)} 分钟`, "warning"));
  if (a.home) out.push(ui.badge("home 库"));
  return out;
}

function stepRows(a: HxoaAgentActivity): ViewRow[] {
  const p = a.plan!;
  return p.steps.map((s, i) => {
    const done = i < p.done;
    const now = i === p.done;
    return { id: `s${i}`, title: `${i + 1}. ${s}`, value: done ? "完成" : now ? "进行中" : "待做", tone: done ? "success" : now ? "primary" : "muted", dim: !done && !now };
  });
}

/** 一个文件一格: 目录作标签, 文件名作值, 横排换行像一串小片。 */
const fileCell = (f: string): ViewCell => {
  const i = f.lastIndexOf("/");
  return i < 0 ? { label: "", value: f } : ui.cell(f.slice(0, i + 1), f.slice(i + 1));
};

const OP_TEXT: Record<string, string> = { read: "读", write: "写", exec: "执行", commit: "提交", git: "git", ckpt: "检查点", gate: "门禁", connect: "连接" };

const opTone = (r: HxoaOp): ViewTone | undefined => (r.ok === false ? "danger" : undefined);

function timeline(a: HxoaAgentActivity, at: Clock): ViewRow[] {
  return a.recent.slice(0, TIMELINE).map((r, i) => ({
    id: `r${i}`,
    title: clip(r.target || r.op, 80),
    facts: [{ label: r.act ? `${r.op} ${r.act}` : r.op, time: ui.time(at(r.at), "ago") }],
    value: r.dur !== undefined ? dur(r.dur) : (OP_TEXT[r.op] ?? r.op),
    ...(opTone(r) ? { tone: opTone(r), badges: [ui.badge("失败", "danger")] } : {}),
  }));
}

/** 点开一个 Agent: 计划进度与步骤, 最近检查点, 改过的文件, 最近操作的时间线。 */
function detail(a: HxoaAgentActivity, at: Clock): ViewNode[] {
  const out: ViewNode[] = [];
  if (a.plan) {
    const next = hxoaPlanNext(a.plan);
    out.push(ui.progress(a.plan.done, a.plan.steps.length, { label: next ? `正在: ${clip(next, 60)}` : "计划全部完成", tone: next ? "primary" : "success", live: a.state === "working" && next !== null }));
    out.push(ui.list(stepRows(a)));
  }
  if (a.ckpt) {
    const c = a.ckpt;
    out.push(ui.kv([ui.cell("最近检查点", c.phase), ui.cell("决定", clip(c.decision)), ...(c.result ? [ui.cell("结果", clip(c.result))] : []), { label: "时间", time: ui.time(at(c.at), "ago") }]));
  }
  if (a.files.length) {
    const more = a.files.length > FILES_SHOWN ? ` (另有 ${a.files.length - FILES_SHOWN} 个)` : "";
    const head = ui.cell("改过的文件", `${a.files.length} 个${more}${a.repos.length ? `, 仓库 ${a.repos.join(", ")}` : ""}`);
    out.push(ui.kv([head, ...a.files.slice(0, FILES_SHOWN).map(fileCell)]));
  }
  out.push(ui.section("最近操作", [ui.list(timeline(a, at), "还没有操作")], { fold: true, summary: `共 ${a.ops} 次操作, 写入 ${a.writes} 次` }));
  return out;
}

export function agentRow(a: HxoaAgentActivity, at: Clock, local: number): ViewRow {
  const st = STATE[a.state];
  return {
    id: `a:${a.id}`,
    title: hxoaAgentName(a),
    subtitle: a.ws,
    note: clip(`${a.ws} · ${doing(a)}`),
    value: st.text,
    tone: st.tone,
    dim: a.state === "quiet",
    facts: facts(a, at),
    badges: badges(a, at, local),
    spark: a.spark,
    time: { ...ui.time(at(a.last), "ago"), label: "最后操作 " },
    detail: detail(a, at),
  };
}

type ConnAct = { c: HxoaConnRow; act?: HxoaActivity; err?: string; old?: boolean; down?: number };

const watchAction = (c: HxoaConnRow) => ui.action("watch", c.watch ? "关闭提醒" : "开启提醒", { args: { conn: c.id, on: !c.watch }, icon: "bell" });

/** 一台 hxoa: 断线是红色提示带断了多久, 太老是黄色提示; 连得上就列它的 Agent。 */
export function connBlock(x: ConnAct, local: number): ViewNode {
  const { c } = x;
  const acts = ui.actions([watchAction(x.c), ui.action("refresh", "刷新", { icon: "refresh-cw" })]);
  if (x.down !== undefined) return ui.section(c.name, [ui.banner("danger", x.err ?? "连不上", { title: `连不上, 已断开 ${downFor(local - x.down)}` }), acts], { summary: "连不上" });
  if (x.old) return ui.section(c.name, [ui.banner("warning", x.err ?? "", { title: "hxoa 版本太老" }), acts]);
  if (!x.act) return ui.section(c.name, [ui.banner("danger", x.err ?? "取不到活动"), acts]);
  const at = clock(x.act, local);
  const agents = x.act.agents;
  const live = agents.filter((a) => a.state !== "quiet");
  const quiet = agents.filter((a) => a.state === "quiet");
  const working = agents.filter((a) => a.state === "working").length;
  const nodes: ViewNode[] = [ui.list(live.map((a) => agentRow(a, at, local)), quiet.length ? "现在没有活跃的 Agent" : NO_AGENTS)];
  if (quiet.length) nodes.push(ui.section(`静默 ${quiet.length} 个`, [ui.list(quiet.map((a) => ({ ...agentRow(a, at, local), detail: undefined })))], { fold: true, summary: "超过 30 分钟没有操作" }));
  nodes.push(acts);
  return ui.section(c.name, nodes, { summary: `${working} 个在干活 · ${agents.length} 个 Agent${c.watch ? "" : " · 提醒已关"}` });
}

/** 各 Agent 的每分钟操作数按右端 (最近一分钟) 对齐相加。 */
export function sparkSum(xs: number[][]): number[] {
  const len = Math.max(0, ...xs.map((x) => x.length));
  return Array.from({ length: len }, (_, i) => sum(xs.map((x) => x[i - (len - x.length)] ?? 0)));
}

async function load(svc: HxoaService, c: HxoaConnRow, local: number): Promise<ConnAct> {
  try {
    const act = await svc.activity(c.id);
    svc.markUp(c.id, true);
    return { c, act };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    if (e instanceof HxoaDown) return { c, err, down: svc.markDown(c.id, local).since };
    svc.markUp(c.id, true);
    return { c, err, old: (e as { code?: string }).code === HXOA_OLD_CODE };
  }
}

/** 整页: 并行数字, 每台 hxoa 一段; 每 5 秒重取 (只在页面可见时)。 */
export async function renderActivity(svc: HxoaService, local = Date.now()): Promise<PluginView> {
  const conns = svc.conns().filter((c) => c.kind === HXOA_KIND_ADMIN);
  if (!conns.length) return ui.view([ui.empty(ACTIVITY_EMPTY)]);
  const all = await Promise.all(conns.map((c) => load(svc, c, local)));
  const agents = all.flatMap((x) => x.act?.agents ?? []);
  const n = (s: HxoaAgentState) => agents.filter((a) => a.state === s).length;
  const spark = sparkSum(agents.map((a) => a.spark));
  const down = all.filter((x) => x.down !== undefined).length;
  const stats = [ui.cell("并行干活", String(n("working")), "success"), ui.cell("空闲", String(n("idle")), "primary"), ui.cell("静默", String(n("quiet")), "muted"), ui.cell("近 30 分钟操作", String(sum(spark))), ...(down ? [ui.cell("连不上", `${down} 台`, "danger")] : [])];
  return ui.view([ui.stats(stats), ...all.map((x) => connBlock(x, local))], {
    refresh: { everySec: POLL_S },
    kpi: [{ ...ui.cell("并行干活", String(n("working")), n("working") ? "success" : "muted"), spark }],
  });
}
