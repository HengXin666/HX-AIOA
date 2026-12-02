import { METRO_SENSE_CALL, type MetroFix, type PluginView, type ViewReply, type ViewRow } from "@hx-aioa/protocol";
import { recipes } from "../plugins/sdk/recipes";
import type { ViewArgs } from "../plugins/sdk/types";
import { ui } from "../plugins/sdk/view";
import { MAX_ROUTES } from "./constants";
import { wgsToGcj } from "./coord";
import type { MetroService } from "./service";
import type { CommuteRoute } from "./store";
import { clock, eta, idxNow, type Trip } from "./trips";

const DAY_NAMES = ["一", "二", "三", "四", "五", "六", "日"];
const PHASE_TEXT: Record<Trip["loc"]["phase"], string> = { pending: "等出发", near_origin: "在起点附近", in_station: "已进站", riding: "车上", near_dest: "快到了", arrived: "已到达" };
const daysText = (d: string) => (d === "12345" ? "工作日" : d === "1234567" ? "每天" : `周${[...d].map((x) => DAY_NAMES[Number(x) - 1]).join("")}`);

function routeRow(r: CommuteRoute): ViewRow {
  return {
    id: r.id,
    title: r.name,
    subtitle: `${r.a} → ${r.b}`,
    ...(r.at ? { facts: [ui.cell("出发", r.at), ui.cell("哪天", daysText(r.days))] } : {}),
    ...(r.at && !r.on ? { dim: true, badges: [ui.badge("定时已关", "muted")] } : {}),
    ...(r.at ? { toggle: { on: r.on, action: ui.action("toggle", "定时推送", { args: { id: r.id } }) } } : {}),
    actions: [ui.action("start", "现在出发", { tone: "primary", icon: "send", args: { id: r.id } }), ui.action("remove", "删除", { tone: "danger", icon: "trash-2", args: { id: r.id }, confirm: `删除 "${r.name}"?` })],
  };
}

function tripNodes(svc: MetroService, t: Trip, now: number) {
  const idx = idxNow(t, now);
  const first = t.plan.legs[0]!;
  return [
    ui.section(
      `${t.plan.from} → ${t.plan.to}`,
      [
        ui.kv([ui.cell("阶段", PHASE_TEXT[t.loc.phase], "primary"), ui.cell("上车", `${first.lineName} ${clock(first.board + t.shift)}`), ui.cell("到达", clock(eta(t)))]),
        ui.progress(idx, Math.max(1, t.path.length - 1), { label: svc.net.stations[t.path[idx]!]!.name, live: true }),
        ui.actions([ui.action("stop", "结束行程", { tone: "danger", icon: "check", confirm: "结束这趟行程?" })]),
      ],
      { summary: PHASE_TEXT[t.loc.phase] },
    ),
  ];
}

const ADD_FIELDS = [
  { name: "a", label: "起点站", type: "text" as const, placeholder: "车公庙" },
  { name: "b", label: "终点站", type: "text" as const, placeholder: "深圳北站" },
  { name: "at", label: "定时出发 (可空)", type: "text" as const, placeholder: "07:50" },
  { name: "days", label: "哪几天", type: "select" as const, value: "12345", options: [{ value: "12345", label: "工作日" }, { value: "1234567", label: "每天" }, { value: "67", label: "周末" }] },
  { name: "name", label: "名字 (可空)", type: "text" as const, placeholder: "上班" },
];

/** 插件页: 进行中的行程在最上, 常用路线列表, 添加表单折叠在最后。 */
export function renderPage(svc: MetroService, u: string, now = Date.now()): PluginView {
  const t = svc.trip(u);
  const routes = svc.store.routes(u);
  const head = t ? tripNodes(svc, t, now) : [];
  const add = routes.length < MAX_ROUTES ? [ui.section("添加常用路线", [ui.form("add", ADD_FIELDS, [ui.action("add", "添加", { tone: "primary", icon: "plus" })])], { fold: true, summary: "起点, 终点, 可选定时" })] : [];
  return ui.view([...head, ui.list(routes.map(routeRow), "还没有常用路线, 在下面添加"), ...add, ui.text(`数据: ${svc.net.source}; 到站时间按时刻表估算`, { tone: "muted", size: "s" })], { refresh: { everySec: 30 } });
}

/** 总览卡片: 有行程时显示进度, 没有时一句空态。 */
export function renderGlance(svc: MetroService, u: string, now = Date.now()): PluginView {
  const t = svc.trip(u);
  if (!t) return recipes.glance({ empty: "没有进行中的行程", everySec: 60 });
  return recipes.glance({ stats: [ui.cell("阶段", PHASE_TEXT[t.loc.phase]), ui.cell("到达", clock(eta(t)))], rows: [{ id: t.id, title: `${t.plan.from} → ${t.plan.to}`, subtitle: svc.net.stations[t.path[idxNow(t, now)]!]!.name }], empty: "", everySec: 60 });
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
  if (call === "add") return void (await svc.addRoute(u, args));
  if (call === "toggle") return void (await svc.toggleRoute(u, id));
  if (call === "remove") return void (await svc.removeRoute(u, id));
  if (call === "stop") return void (await svc.stop(u));
  // 手机感知 (#223): 进出常用路线起终点站的围栏时手机上报一次定位与气压
  if (call === METRO_SENSE_CALL) return void (await svc.report(u, senseFix(args)));
  if (call === "start") {
    const t = await svc.start(u, { route: id });
    return { toast: `${t.plan.from} → ${t.plan.to}, 预计 ${clock(t.plan.arrive)} 到` };
  }
}
