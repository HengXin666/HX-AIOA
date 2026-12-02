import assert from "node:assert/strict";
import { test } from "node:test";
import { PERM_LOCATION, checkSense, parseManifest, type SenseSpec } from "@hx-aioa/protocol";
import type { PluginContext } from "../src/plugins/sdk/types";
import { OWNER, hub, row } from "./sdk-fixture";

// #223: 手机感知 (地理围栏 + 气压) 的要求: 权限, 校验, 存取, 通知手机重拉
const ID = "dev.sensor";
const spec: SenseSpec = { fences: [{ id: "a", lat: 22.53, lon: 114.02, r: 250 }], pressure: true, view: "main", call: "fix" };

function world(perms: string[]) {
  let ctx: PluginContext | null = null;
  const def = { id: ID, create: () => ({}), boot: (_s: unknown, c: PluginContext) => void (ctx = c), views: { main: { render: () => ({ v: 1, nodes: [] }) } } };
  const h = hub({ [ID]: def }, [row(ID, { permissions: perms })], { [OWNER]: [ID] });
  const frames: unknown[] = [];
  Object.assign(h.core, { sockets: { toUser: (_u: string, _o: string, f: unknown) => void frames.push(f) } });
  h.host.boot();
  return { ...h, ctx: () => ctx!, frames };
}

test("手机感知: 声明了权限才能用, 存下要求并通知手机重拉, null 撤掉", async () => {
  const w = world([PERM_LOCATION]);
  await w.ctx().sense(OWNER, spec);
  assert.deepEqual(w.host.sense.list(OWNER), [{ plugin: ID, spec }]);
  assert.deepEqual(w.frames, [{ t: "sense_sync" }]);
  await assert.rejects(w.ctx().sense(OWNER, { ...spec, view: "nope" }), /没有界面 nope/);
  await w.ctx().sense(OWNER, null);
  assert.deepEqual(w.host.sense.list(OWNER), []);
  const bare = world([]);
  await assert.rejects(bare.ctx().sense(OWNER, spec), /device.location/);
});

test("手机感知: 地点与动作的校验, 权限只给带服务端代码的插件", () => {
  assert.equal(checkSense(spec), null);
  assert.match(checkSense({ ...spec, fences: [{ id: "a", lat: 22, lon: 114, r: 50 }] })!, /半径/);
  assert.match(checkSense({ ...spec, fences: [spec.fences[0], spec.fences[0]] })!, /不重复/);
  assert.match(checkSense({ ...spec, call: "" })!, /view 与 call/);
  const m = parseManifest({ id: "dev.web", name: "x", summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "x" }, api: "2", engines: { aioa: "^2" }, permissions: [PERM_LOCATION] });
  assert.match(String(m), /只给带服务端代码的插件/);
});
