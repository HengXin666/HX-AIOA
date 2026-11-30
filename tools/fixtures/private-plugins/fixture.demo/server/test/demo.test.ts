import assert from "node:assert/strict";
import { test } from "node:test";
import { BOB, OWNER, hub, row } from "@hx-aioa/server/testing";
import { checkPluginView } from "@hx-aioa/protocol";
import demo, { DEMO_ID, DEMO_VIEW } from "../plugin";

const req = (core: unknown, who: unknown) => ({ core, who, req: new Request("http://x/"), url: new URL("http://x/"), params: [] }) as never;

test("挂载的私有插件走同一套宿主: 没启用 404, 启用后按账号可用, 表名带插件前缀", async () => {
  const { core, host } = hub({ [DEMO_ID]: demo }, [row(DEMO_ID)], { [OWNER]: [DEMO_ID] });
  const [ping] = host.routes();
  const bob = { owner: false, key: { scopes: [] }, member: { user: { id: BOB, role: "member" }, session: "" } };
  assert.equal((await ping!.handler(req(core, bob))).status, 404);
  const res = await ping!.handler(req(core, { owner: true }));
  assert.deepEqual(await res.json(), { uid: OWNER, table: "p_fixture_demo_hits" });
});

test("私有插件的界面经宿主渲染与执行动作, 结果是合法的插件界面", async () => {
  const { host } = hub({ [DEMO_ID]: demo }, [row(DEMO_ID)], { [OWNER]: [DEMO_ID] });
  const v = await host.view(DEMO_ID, DEMO_VIEW, OWNER);
  assert.deepEqual(checkPluginView(v), []);
  assert.equal((await host.act(DEMO_ID, DEMO_VIEW, OWNER, "ping", {})).toast, "收到");
});
