import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER, hub, row } from "./sdk-fixture";

// #1189: 界面定时重取 (refresh.everySec) 只认清单 budget.viewPoll, 没声明就丢掉; 推送重取 (refresh.data) 照常
const { checkManifest, dailyRequests, gateViewPoll, parseManifest } = await import("@hx-aioa/protocol");
const { ui } = await import("../src/plugins/sdk/view");
const { recipes } = await import("../src/plugins/sdk/recipes");

const ID = "demo.poll";
const VIEW = `${ID}.main`;
const VIEWS = { contributes: { views: [{ id: VIEW, title: "看板" }] } };
const POLL = { everySec: 120, why: "上游没有推送" };

function world(every: number, budget?: unknown, shipped?: unknown) {
  const def = {
    id: ID,
    ...(shipped ? { manifest: { budget: shipped } } : {}),
    create: () => ({}),
    views: { [VIEW]: { render: () => ui.view([ui.text("x")], { refresh: { data: true, everySec: every } }), act: () => ({ view: ui.view([ui.text("y")], { refresh: { everySec: every } }) }), calls: ["x"] } },
  };
  return hub({ [ID]: def }, [row(ID, { ...VIEWS, ...(budget ? { budget } : {}) })], { [OWNER]: [ID] });
}

test("界面重取: 没声明 budget.viewPoll 时宿主丢掉 everySec, 保留 data; 动作回包的界面同样处理", async () => {
  const w = world(30);
  assert.deepEqual((await w.host.view(ID, VIEW, OWNER)).refresh, { data: true });
  const r = await w.host.act(ID, VIEW, OWNER, "x", {});
  assert.equal(r.view?.refresh, undefined, "只有 everySec 时整个 refresh 拿掉");
});

test("界面重取: 声明了取声明与界面值较慢的; 白名单清单没写时用随部署的清单", async () => {
  assert.equal((await world(30, { viewPoll: POLL }).host.view(ID, VIEW, OWNER)).refresh?.everySec, 120);
  assert.equal((await world(300, { viewPoll: POLL }).host.view(ID, VIEW, OWNER)).refresh?.everySec, 300);
  assert.equal((await world(5, undefined, { viewPoll: { everySec: 5, why: "老版本没推送" } }).host.view(ID, VIEW, OWNER)).refresh?.everySec, 5);
});

test("gateViewPoll: 没写 everySec 原样返回, 丢掉时给一句告警", () => {
  const v = ui.view([ui.text("x")], { refresh: { data: true } });
  assert.equal(gateViewPoll(undefined, v).view, v);
  const g = gateViewPoll({}, ui.view([ui.text("x")], { refresh: { everySec: 60 } }));
  assert.equal(g.view.refresh, undefined);
  assert.match(g.warn ?? "", /budget\.viewPoll/);
  assert.deepEqual(recipes.glance({ empty: "空", data: true }).refresh, { data: true }, "总览卡片可只用推送");
});

test("清单 budget.viewPoll: 要整数秒与理由; 计入每天估算 (按可见一小时)", () => {
  const base = { id: ID, name: ID, summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: ID }, api: "2", engines: { aioa: "^2" }, server: true };
  assert.equal(typeof parseManifest({ ...base, budget: { viewPoll: { everySec: 2, why: "x" } } }), "string");
  assert.equal(typeof parseManifest({ ...base, budget: { viewPoll: { everySec: 60 } } }), "string");
  const m = parseManifest({ ...base, budget: { viewPoll: { everySec: 60, why: "上游没有推送" } } });
  assert.notEqual(typeof m, "string");
  assert.equal(dailyRequests(m as never), 60);
  assert.ok(checkManifest({ ...base, budget: { viewPoll: POLL } }).manifest);
});
