import { METRO_SENSE_CALL, type MetroFix, type PluginView, type ViewNode, type ViewReply, type ViewRow, type ViewTimelineItem } from "@hx-aioa/protocol";
import { recipes } from "../plugins/sdk/recipes";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { MAX_ROUTES, MAX_WALK_MIN, METRO_CALL } from "./constants";
import { wgsToGcj } from "./coord";
import type { MetroService } from "./service";
import type { CommuteRoute } from "./store";
import { WAITING, boardAt, clock, eta, idxNow, leaveAt, options, type Trip } from "./trips";

const DAY_NAMES = ["一", "二", "三", "四", "五", "六", "日"];
const PHASE_TEXT: Record<Trip["loc"]["phase"], string> = { pending: "出发前", near_origin: "在起点附近", in_station: "已进站", riding: "车上", near_dest: "快到了", arrived: "已到达" };
const daysText = (d: string) => (d === "12345" ? "工作日" : d === "1234567" ? "每天" : `周${[...d].map((x) => DAY_NAMES[Number(x) - 1]).join("")}`);

const walkText = (m: number) => (m ? `${m} 分钟` : "未设");

/** 一条常用路线: 来回两个方向各一个按钮 (上下班同一条), 步行时间在点开后改。 */
function routeRow(r: CommuteRoute): ViewRow {
  const facts = [...(r.at ? [ui.cell("提醒", r.at), ui.cell("哪天", daysText(r.days))] : []), ui.cell(`走到${r.a}`, walkText(r.wa)), ui.cell(`走到${r.b}`, walkText(r.wb))];
  const walk = ui.form(
    "walk",
    [
      { name: "wa", label: `从出发地走到 ${r.a} (分钟)`, type: "number", value: r.wa, min: 0, max: MAX_WALK_MIN },
      { name: "wb", label: `从出发地走到 ${r.b} (分钟, 回程用)`, type: "number", value: r.wb, min: 0, max: MAX_WALK_MIN },
    ],
    [ui.action("walk", "保存步行时间", { args: { id: r.id } })],
  );
  return {
    id: r.id,
    title: r.name,
    subtitle: `${r.a} ⇄ ${r.b}`,
    facts,
    ...(r.at && !r.on ? { dim: true, badges: [ui.badge("定时已关", "muted")] } : {}),
    ...(r.at ? { toggle: { on: r.on, action: ui.action("toggle", "定时提醒", { args: { id: r.id } }) } } : {}),
    actions: [
      ui.action("start", `去${r.b}`, { tone: "primary", icon: "send", args: { id: r.id, dir: "ab" } }),
      ui.action("start", `回${r.a}`, { icon: "send", args: { id: r.id, dir: "ba" } }),
      ui.action("remove", "删除", { tone: "danger", icon: "trash-2", args: { id: r.id }, confirm: `删除 "${r.name}"?` }),
    ],
    detail: [walk],
  };
}

/** 出发前 / 等车时可选的几班: 几点出门 (设了步行), 上车, 到达, 走法。 */
function optionRows(t: Trip, now: number): ViewRow[] {
  return options(t).map((o, i) => {
    const leave = t.loc.phase === "pending" ? leaveAt(t, o) : null;
    const board = boardAt(t, o);
    const way = o.legs.map((l) => `${l.lineName}${l.from === o.from ? "" : ` (${l.from}换)`}`).join(" → ");
    return {
      id: `o${i}`,
      title: `${clock(board)} 上车 · ${clock(o.arrive + t.shift)} 到`,
      subtitle: way,
      // 等车的倒计时交给客户端每秒走 (time in), 服务端不必定时重画
      ...(leave !== null ? { value: `${clock(leave)} 出门` } : { time: ui.time(board, "in") }),
      ...(i === 0 ? { tone: "primary" as const } : { dim: leave !== null && leave < now }),
    };
  });
}

/**
 * 车上的走法 (1.13 时间线, #2438): 上车, 每次换乘, 到达各一条, 时刻含晚点校正; 过了的变淡, 下一站点亮。
 * 老端由宿主降级成 rail, 插件不用分端。
 */
function legsTimeline(t: Trip, now: number): ViewNode {
  const stops = [
    ...t.plan.legs.map((l, i) => ({ id: `l${i}`, at: l.board + t.shift, title: `${l.from} ${i ? "换乘" : "上车"}`, text: `${l.lineName} 往${l.toward} · ${l.stops} 站`, icon: i ? "refresh-cw" : "send" })),
    { id: "end", at: eta(t), title: `${t.plan.to} 到达`, icon: "circle-check" },
  ];
  const next = stops.findIndex((x) => x.at > now);
  const items: ViewTimelineItem[] = stops.map(({ at, ...x }, i) => ({ ...x, time: ui.time(at, "clock"), ...(i === next ? { tone: "primary" as const } : i < next || next < 0 ? { tone: "muted" as const } : {}) }));
  return { t: "timeline", items };
}

function tripNodes(svc: MetroService, t: Trip, now: number) {
  const idx = idxNow(t, now);
  const first = t.plan.legs[0]!;
  const waiting = WAITING.includes(t.loc.phase);
  const leave = t.loc.phase === "pending" ? leaveAt(t) : null;
  const head = ui.kv([
    ui.cell("阶段", PHASE_TEXT[t.loc.phase], "primary"),
    ...(leave !== null ? [ui.cell("出门", clock(leave), "primary")] : []),
    ui.cell("上车", `${first.lineName} ${clock(first.board + t.shift)}`),
    ui.cell("到达", clock(eta(t))),
  ]);
  const body = waiting
    ? [head, ui.list(optionRows(t, now)), ui.actions([ui.action("board", "已上车", { tone: "primary", icon: "check" }), ui.action("stop", "结束行程", { tone: "danger", confirm: "结束这趟行程?" })])]
    : [head, ui.progress(idx, Math.max(1, t.path.length - 1), { label: svc.net.stations[t.path[idx]!]!.name, live: true }), legsTimeline(t, now), ui.actions([ui.action("stop", "结束行程", { tone: "danger", icon: "check", confirm: "结束这趟行程?" })])];
  return [ui.section(`${t.plan.from} → ${t.plan.to}`, body, { summary: PHASE_TEXT[t.loc.phase] })];
}

const ADD_FIELDS = [
  { name: "a", label: "起点站", type: "text" as const, placeholder: "车公庙" },
  { name: "b", label: "终点站", type: "text" as const, placeholder: "深圳北站" },
  { name: "at", label: "定时提醒 (可空, 在家看几点出门)", type: "text" as const, placeholder: "07:50" },
  { name: "days", label: "哪几天", type: "select" as const, value: "12345", options: [{ value: "12345", label: "工作日" }, { value: "1234567", label: "每天" }, { value: "67", label: "周末" }] },
  { name: "wa", label: "走到起点站几分钟 (可空)", type: "number" as const, min: 0, max: MAX_WALK_MIN },
  { name: "wb", label: "回程走到终点站几分钟 (可空)", type: "number" as const, min: 0, max: MAX_WALK_MIN },
  { name: "name", label: "名字 (可空)", type: "text" as const, placeholder: "上班" },
];

/** 插件页: 进行中的行程在最上, 常用路线列表, 添加表单折叠在最后; 行程与路线变了经 pdata_sync 重取 (#1189)。 */
/** 别人共享给我的实时行程 (#1192): 每人一段, 有行程显示起终点, 现在到哪, 预计到达; 只读。 */
function sharedNodes(svc: MetroService, u: string, now: number) {
  return svc.sharedTrips(u).map(({ owner, name, trip: t }) => {
    if (!t) return ui.section(`${name} 的行程`, [ui.text("现在没有进行中的行程", { tone: "muted", size: "s" })]);
    const at = svc.net.stations[t.path[idxNow(t, now)]!]?.name ?? "";
    return ui.section(`${name} 的行程`, [ui.list([{ id: `${owner}:${t.id}`, title: `${t.plan.from} → ${t.plan.to}`, subtitle: `${at ? `现在 ${at}, ` : ""}预计 ${clock(eta(t))} 到` }], "")]);
  });
}

export function renderPage(svc: MetroService, u: string, now = Date.now()): PluginView {
  const t = svc.trip(u);
  const routes = svc.store.routes(u);
  const head = t ? tripNodes(svc, t, now) : [];
  const add = routes.length < MAX_ROUTES ? [ui.section("添加常用路线", [ui.form("add", ADD_FIELDS, [ui.action("add", "添加", { tone: "primary", icon: "plus" })])], { fold: true, summary: "起点, 终点, 可选定时与步行时间" })] : [];
  const tip = "一条路线来回用: 去程从起点出发, 回程从终点出发; 快捷方式按你在哪头自动选方向。";
  return ui.view([...head, ...sharedNodes(svc, u, now), ui.list(routes.map(routeRow), "还没有常用路线, 在下面添加"), ...add, ui.text(tip, { tone: "muted", size: "s" }), ui.text(`数据: ${svc.net.source}; 到站时间按时刻表估算`, { tone: "muted", size: "s" })], { refresh: { data: true } });
}

/** 总览卡片: 有行程时显示进度, 没有时一句空态; 都不定时拉, 行程开始, 推进, 结束时经 pdata_sync 重取。 */
export function renderGlance(svc: MetroService, u: string, now = Date.now()): PluginView {
  const t = svc.trip(u);
  if (!t) return recipes.glance({ empty: "没有进行中的行程", data: true });
  return recipes.glance({ stats: [ui.cell("阶段", PHASE_TEXT[t.loc.phase]), ui.cell("到达", clock(eta(t)))], rows: [{ id: t.id, title: `${t.plan.from} → ${t.plan.to}`, subtitle: svc.net.stations[t.path[idxNow(t, now)]!]!.name }], empty: "", data: true });
}

// 手机感知上报的 args (protocol SenseArgs, GPS 原始坐标) 换成一次位置上报 (GCJ-02); 气压字段叫 hpa
export function senseFix(a: ViewArgs): MetroFix {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const f: MetroFix = {};
  for (const [k, from] of [["ts", "ts"], ["acc", "acc"], ["pressure", "hpa"]] as const) if (n(a[from]) !== undefined) f[k] = n(a[from]);
  const [lat, lon] = [n(a.lat), n(a.lon)];
  if (lat !== undefined && lon !== undefined) [f.lat, f.lon] = wgsToGcj(lat, lon);
  return f;
}

export async function actPage(svc: MetroService, u: string, call: string, args: ViewArgs): Promise<ViewReply | void> {
  const id = String(args.id ?? "");
  if (call === METRO_CALL.add) return void (await svc.addRoute(u, args));
  if (call === METRO_CALL.toggle) return void (await svc.toggleRoute(u, id));
  if (call === METRO_CALL.remove) return void (await svc.removeRoute(u, id));
  if (call === METRO_CALL.stop) return void (await svc.stop(u));
  if (call === METRO_CALL.walk) return void svc.editWalk(u, id, args);
  if (call === METRO_CALL.board) {
    const t = await svc.board(u);
    return t ? { toast: `已上车, 预计 ${clock(eta(t))} 到 ${t.plan.to}` } : { toast: "没有进行中的行程" };
  }
  // 手机感知 (#223): 进出常用路线起终点站的围栏时手机上报一次定位与气压
  if (call === METRO_SENSE_CALL) return void (await svc.report(u, senseFix(args)));
  if (call === METRO_CALL.start) {
    const t = await svc.start(u, { route: id, dir: typeof args.dir === "string" ? args.dir : undefined });
    const leave = leaveAt(t);
    return { toast: `${t.plan.from} → ${t.plan.to}, ${leave !== null ? `${clock(leave)} 出门, ` : ""}预计 ${clock(t.plan.arrive)} 到` };
  }
}
