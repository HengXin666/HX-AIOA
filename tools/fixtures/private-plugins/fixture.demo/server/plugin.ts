import { GET, ROOM, defineServerPlugin, json, personOf, route, ui } from "@hx-aioa/server/sdk";
import manifest from "../plugin.json";

export const DEMO_ID = "fixture.demo";
export const PATH_DEMO = "/api/v1/fixture-demo/ping";
export const DEMO_VIEW = "fixture.demo.board";

/** 私有源服务端插件的最小样子: 一个按账号门控的接口, 表名经 ctx.table 加前缀。 */
export default defineServerPlugin({
  id: DEMO_ID,
  manifest,
  create: (ctx) => ({ table: ctx.table("hits") }),
  // 界面 (#209): 私有插件的界面也只写在自己的服务端代码里
  views: { [DEMO_VIEW]: { render: (_svc, uid) => ui.view([ui.text(`你好 ${uid}`), ui.actions([ui.action("ping", "点一下")])]), act: () => ({ toast: "收到" }), calls: ["ping"] } },
  routes: (ctx) => [route(GET, PATH_DEMO, ROOM, (c) => json({ uid: personOf(c.core, c.who), table: ctx.table("hits") }))],
});
