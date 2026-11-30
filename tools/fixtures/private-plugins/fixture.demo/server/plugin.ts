import { GET, ROOM, defineServerPlugin, json, personOf, route } from "@hx-aioa/server/sdk";
import manifest from "../plugin.json";

export const DEMO_ID = "fixture.demo";
export const PATH_DEMO = "/api/v1/fixture-demo/ping";

/** 私有源服务端插件的最小样子: 一个按账号门控的接口, 表名经 ctx.table 加前缀。 */
export default defineServerPlugin({
  id: DEMO_ID,
  manifest,
  create: (ctx) => ({ table: ctx.table("hits") }),
  routes: (ctx) => [route(GET, PATH_DEMO, ROOM, (c) => json({ uid: personOf(c.core, c.who), table: ctx.table("hits") }))],
});
