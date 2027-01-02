// 高占用告警 (tools/probe-alert.mjs, #2128): 连续超限才发, 同一分钟合并, 冷却内不重复, 恢复只对发出去过的; 进群带 @ 与议题
import assert from "node:assert/strict";
import { test } from "node:test";
import { Alerter, alertRules, alertText, groupBody, groupTarget, psiSome, pushGroup, swapPercent } from "../../tools/probe-alert.mjs";

const MIN = 60_000;
const rules = alertRules({});
const clock = () => {
  let t = 1_800_000_000_000;
  return { now: () => t, tick: () => (t += MIN) };
};
const keys = (xs: { rule: { key: string } }[]) => xs.map((x) => x.rule.key);

test("连续 3 分钟超限才发, 同一分钟触发的几项合并成一条", () => {
  const c = clock();
  const a = new Alerter({ rules, now: c.now });
  const hot = { cpu: 50, mem: 95, loadc: 6.1 };
  assert.deepEqual(keys(a.check(hot).fired), []);
  c.tick();
  assert.deepEqual(keys(a.check(hot).fired), []);
  c.tick();
  const out = a.check(hot);
  assert.deepEqual(keys(out.fired), ["mem", "loadc"]);
  assert.equal(alertText("vps", out), "主机 vps 占用高, 连续 3 分钟超限: 内存 95% (阈值 90%), 每核负载 6.1 (阈值 2)");
  c.tick();
  assert.deepEqual(a.check(hot), { fired: [], recovered: [] }, "持续超限不重复发");
});

test("恢复发一条; 冷却 30 分钟内再超限不发, 也不发它的恢复; 过了冷却再发", () => {
  const c = clock();
  const a = new Alerter({ rules, now: c.now });
  const run = (v: Record<string, number>, n = 1) => {
    let last = { fired: [], recovered: [] } as ReturnType<Alerter["check"]>;
    for (let i = 0; i < n; i++, c.tick()) last = a.check(v);
    return last;
  };
  assert.deepEqual(keys(run({ swap: 99 }, 3).fired), ["swap"]);
  assert.deepEqual(keys(run({ swap: 10 }).recovered), ["swap"]);
  assert.deepEqual(run({ swap: 99 }, 3).fired, [], "冷却内");
  assert.deepEqual(run({ swap: 10 }).recovered, [], "没发出去的不发恢复");
  c.tick();
  for (let i = 0; i < 30; i++) c.tick();
  assert.deepEqual(keys(run({ swap: 99 }, 3).fired), ["swap"], "过了冷却");
});

test("阈值设 0 关掉该项, 环境变量改阈值", () => {
  const r = alertRules({ AIOA_ALERT_CPU: "0", AIOA_ALERT_LOAD: "1.5" });
  assert.ok(!r.some((x) => x.key === "cpu"));
  assert.equal(r.find((x) => x.key === "loadc")?.limit, 1.5);
});

test("读 swap 与内存压力", () => {
  assert.equal(swapPercent("SwapTotal:  1000 kB\nSwapFree:   250 kB\n"), 75);
  assert.equal(swapPercent("SwapTotal:  0 kB\nSwapFree:   0 kB\n"), undefined);
  assert.equal(psiSome("some avg10=1.00 avg60=23.50 avg300=3.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n"), 23.5);
  assert.equal(psiSome(""), undefined);
});

test("进群: 没配令牌或群就不进; 配了带 @ 调度方与议题, 令牌 id 补成 ctx:", async () => {
  assert.equal(groupTarget({ AIOA_ALERT_ROOM: "100008" }), null);
  const t = groupTarget({ AIOA_SERVER: "https://hub.example", AIOA_ALERT_CTX_TOKEN: "hxc_x", AIOA_ALERT_ROOM: "100008", AIOA_ALERT_MENTION: "ctx_895b94b5, u42", AIOA_ALERT_TOPIC: "29480" });
  assert.ok(t);
  const body = groupBody(t, "hi");
  assert.equal(body.room, "100008");
  assert.deepEqual(body.mentions, ["ctx:ctx_895b94b5", "u42"]);
  assert.equal(body.topic, 29480);
  assert.ok(body.cid);
  const calls: { url: string; init: RequestInit }[] = [];
  const status = await pushGroup(t, "hi", { fetchFn: async (url: URL, init: RequestInit) => (calls.push({ url: String(url), init }), new Response("{}", { status: 200 })) });
  assert.equal(status, 200);
  assert.equal(calls[0].url, "https://hub.example/api/v1/ctx/send");
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer hxc_x");
  assert.equal(await pushGroup(t, "hi", { fetchFn: async () => { throw new Error("down"); } }), 0, "发不出去不抛");
});
