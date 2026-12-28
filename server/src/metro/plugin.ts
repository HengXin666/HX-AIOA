import { METRO_GLANCE_VIEW, METRO_PLUGIN, METRO_SENSE_CALL, METRO_VIEW, PATH_METRO_PLAN, PATH_METRO_POSITION, PATH_METRO_TRIP, PATH_METRO_TRIP_AUTO, PATH_METRO_TRIP_STOP, type MetroFix, type MetroTripStart } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.metro/plugin.json";
import { CODE_BAD_REQUEST, DELETE, GET, POST } from "../constants";
import { ROOM, route, type ReqCtx } from "../core";
import { ApiFail, json, readJson } from "../http";
import { dataAcctOf } from "../plugins/who";
import { defineServerPlugin, type PluginRoute } from "../plugins/sdk/types";
import { METRO_CALL, METRO_SHARE_LIVE, METRO_SHARE_TITLE, METRO_SHARE_TRIP, TIMER } from "./constants";
import { MetroService } from "./service";
import { MetroStore } from "./store";
import { clock, leaveAt } from "./trips";
import { actPage, renderGlance, renderPage } from "./view";

// 显式标类型: 经登记表推断会成环
const svcOf = (c: ReqCtx): MetroService => (c.core.l2a as { get: (id: string) => unknown }).get(METRO_PLUGIN) as MetroService;
const acct = (c: ReqCtx) => dataAcctOf(c.core, c.who);
const body = async (c: ReqCtx): Promise<Record<string, unknown>> => {
  const b = await readJson(c.req);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new ApiFail(400, CODE_BAD_REQUEST, "请求体要是 JSON 对象");
  return b as Record<string, unknown>;
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** 只收认识的字段, 类型不对的丢掉 (上报方各种各样, 不因一个字段报错)。 */
function parseFix(b: Record<string, unknown>): MetroFix {
  const f: MetroFix = {};
  for (const k of ["ts", "lat", "lon", "acc", "pressure"] as const) if (num(b[k]) !== undefined) f[k] = num(b[k]);
  if (typeof b.underground === "boolean") f.underground = b.underground;
  if (b.motion === "still" || b.motion === "walk" || b.motion === "vehicle" || b.motion === "unknown") f.motion = b.motion;
  return f;
}

/**
 * 地铁通勤 (深圳): 常用路线, 定时或手动开始行程, 位置上报推断进站, 上车, 到站, 一条消息持续更新。
 * 到站数据经 ArrivalProvider (arrivals.ts), 现在是时刻表估算, 接实时接口只加一个实现。
 */
export const metroPlugin = defineServerPlugin({
  id: METRO_PLUGIN,
  manifest,
  create: (ctx) => new MetroService(ctx, new MetroStore(ctx.sql, { routes: ctx.table("routes"), trip: ctx.table("trip"), fix: ctx.table("fix"), end: ctx.table("end") })),
  schema: (_ctx, svc) => svc().store.init(),
  routes: (): PluginRoute[] => [
    route(GET, PATH_METRO_PLAN, ROOM, async (c) => {
      const q = c.url.searchParams;
      const at = Number(q.get("at")) || Date.now();
      return json(await svcOf(c).plan(acct(c), q.get("from") ?? "", q.get("to") ?? "", at));
    }),
    route(GET, PATH_METRO_TRIP, ROOM, (c) => json({ trip: svcOf(c).trip(acct(c)) })),
    route(POST, PATH_METRO_TRIP, ROOM, async (c) => {
      const b = (await body(c)) as MetroTripStart;
      const pick = (v: unknown) => (typeof v === "string" ? v : undefined);
      return json({ trip: await svcOf(c).start(acct(c), { route: pick(b.route), from: pick(b.from), to: pick(b.to), dir: pick(b.dir) }) });
    }),
    route(DELETE, PATH_METRO_TRIP, ROOM, async (c) => json({ ok: true, stopped: (await svcOf(c).stop(acct(c)), true) })),
    route(POST, PATH_METRO_POSITION, ROOM, async (c) => json(await svcOf(c).report(acct(c), parseFix(await body(c))))),
    // 命令与桌面快捷方式 (#223): message 是执行后给人看的一句
    route(POST, PATH_METRO_TRIP_AUTO, ROOM, async (c) => {
      const t = await svcOf(c).startAuto(acct(c));
      const leave = leaveAt(t);
      return json({ trip: t, message: `${t.plan.from} → ${t.plan.to}, ${leave !== null ? `${clock(leave)} 出门, ` : ""}预计 ${clock(t.plan.arrive)} 到` });
    }),
    route(POST, PATH_METRO_TRIP_STOP, ROOM, async (c) => {
      const had = svcOf(c).trip(acct(c)) !== null;
      await svcOf(c).stop(acct(c));
      return json({ ok: true, message: had ? "行程已结束" : "没有进行中的行程" });
    }),
  ],
  timer: { names: [TIMER], fire: (svc, name) => svc.onTimer(name) },
  // 共享 (#1192): 实时行程一个资源, 只读; 成员在自己的地铁页看到, 行程变了推给成员
  shares: {
    list: () => [{ rid: METRO_SHARE_LIVE, title: METRO_SHARE_TITLE }],
    title: (_svc, _owner, type, rid) => (type === METRO_SHARE_TRIP && rid === METRO_SHARE_LIVE ? METRO_SHARE_TITLE : null),
  },
  views: {
    [METRO_VIEW]: { render: (svc, uid) => renderPage(svc, uid), act: (svc, uid, call, args) => actPage(svc, uid, call, args), calls: [...Object.values(METRO_CALL), METRO_SENSE_CALL] },
    [METRO_GLANCE_VIEW]: { render: (svc, uid) => renderGlance(svc, uid) },
  },
  // 停用时停掉进行中的行程与定时; 启用 (含升级后放行) 时按常用路线补上手机感知的围栏
  changed: async (svc, uid, change) => {
    if (change !== "disabled" && change !== "revoked") return svc.syncSense(uid);
    await svc.stop(uid);
    for (const r of svc.store.routes(uid)) await svc.reschedule(uid, { ...r, on: false });
  },
  purge: (svc, uid) => svc.store.purge(uid),
});
