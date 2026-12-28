import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { timing } from "../src/hxoa/logical";
import { STATE_DOWN_HOLD_MS, STATE_SLOW_HOLD_MS, StateDown } from "../src/hxoa/push-live";
import { BINDS, LOCAL, SPACES, VPS, setup } from "./hxoa-logical-setup";

// #1980: 账号里一台长期离线 (线上 hx-arch), 列工作区每次在主 Hub 干等满 stateMs 再答离线;
// 记住上次没读到又不在线的那台, 下次只短探, 离线提示原样, 回来的当场列出
const real = { ...timing };
before(() => Object.assign(timing, { stateMs: 400, probeMs: 50 }));
after(() => Object.assign(timing, real));

async function harness() {
  const t = await setup(structuredClone(SPACES), BINDS);
  const g = await t.issue();
  t.directAll(g.grant.id);
  t.f.slowMs = 3000;
  const states: string[] = [];
  const net = t.net;
  Object.assign(t.hub as object, {
    net: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith("/state")) states.push(u.origin);
      return net(input, init);
    }) as typeof fetch,
  });
  (t.hub as unknown as { accts: Map<string, unknown> }).accts.clear();
  const list = async () => {
    const t0 = Date.now();
    const r = await t.list(g.token);
    assert.equal(r.status, 200);
    const aioa = r.body.workspaces.find((w) => w.profile === "hx-aioa")!;
    return { ms: Date.now() - t0, aioa, body: r.body };
  };
  const beat = () => t.hub.live.heartbeat(t.conn[LOCAL]!, { type: "heartbeat", at: Date.now(), server: "hxoad/2.31.0", publicUrl: LOCAL, workspaces: SPACES[LOCAL]!.map((w) => ({ id: w.id, name: w.name, tokens: 0, online: [] })), lanes: [] }, Date.now());
  return { t, list, states, beat };
}

test("#1980 离线那台第二次起只短探, 离线提示与等满那次逐字一致, 每次仍真去探", async () => {
  const h = await harness();
  h.t.f.down.add(VPS);
  h.t.f.slow.add(LOCAL);
  const first = await h.list();
  assert.ok(first.ms >= timing.stateMs, `第一次照原路等满: ${first.ms}ms`);
  assert.equal(first.aioa.pick.online, false);
  assert.match(first.aioa.note ?? "", /本机: 读状态超过 0\.4 秒没回/);
  h.states.length = 0;
  const again = await h.list();
  assert.ok(again.ms < timing.stateMs, `第二次只短探: ${again.ms}ms`);
  assert.equal(again.aioa.note, first.aioa.note, "提示文字不变");
  assert.deepEqual(again.body.order, first.body.order);
  assert.ok(h.states.includes(LOCAL), "短探照样去读那台 /state");
});

test("#1980 回来了的那台短探内答上, 当场列出", async () => {
  const h = await harness();
  h.t.f.down.add(VPS);
  h.t.f.slow.add(LOCAL);
  await h.list();
  h.t.f.slow.delete(LOCAL);
  const back = await h.list();
  assert.equal(back.aioa.pick.online, true, JSON.stringify(back.body));
  assert.equal(back.aioa.note ?? "", "");
  h.t.f.slow.add(LOCAL);
  const off = await h.list();
  assert.ok(off.ms >= timing.stateMs, `读到过就清掉记号, 再掉线照原路等满: ${off.ms}ms`);
});

test("#2183 心跳新鲜 (在线) 却等满超时的那台第二次起也短探, 心跳在照旧算在线", async () => {
  const h = await harness();
  h.t.f.down.add(VPS);
  h.t.f.slow.add(LOCAL);
  h.beat();
  const first = await h.list();
  assert.ok(first.ms >= timing.stateMs, `第一次照原路等满: ${first.ms}ms`);
  h.beat();
  h.states.length = 0;
  const again = await h.list();
  assert.ok(again.ms < timing.stateMs, `在线慢机第二次只短探: ${again.ms}ms`);
  assert.equal(again.aioa.pick.online, first.aioa.pick.online, "心跳在按在线算, 和等满那次一样");
  assert.equal(again.aioa.note, first.aioa.note, "提示文字不变");
  assert.ok(h.states.includes(LOCAL), "短探照样去读那台 /state");
});

test("#1980 记号过期 / 在线 / 短探不短于原超时: 照原路等; 短探没回不顺延记号", async () => {
  const d = new StateDown();
  const waits: number[] = [];
  const never = (ms: number) => (waits.push(ms), new Promise<never>(() => undefined));
  const t = { ms: 40, probe: 5 };
  const r0 = await d.read("c", t, never, false, 1000);
  assert.deepEqual(r0, { why: "读状态超过 0.04 秒没回" });
  const H = 1000 + STATE_DOWN_HOLD_MS;
  await d.read("c", t, never, false, H - 1);
  await d.read("c", t, never, false, H);
  await d.read("c", { ms: 5, probe: 5 }, never, false, H + 1);
  assert.deepEqual(waits, [40, 5, 40, 5], "等满 / 短探 / 过期等满 (短探没顺延) / 短探不短于原超时照原路");
  const fast = await d.read("x", t, async () => ({ workspaces: [] }) as never, false, 1);
  assert.ok("ok" in fast);
});

test("#2183 在线且等满超时: 慢机时限内短探, 过期等满一次再记; 快错的在线机不短探", async () => {
  const d = new StateDown();
  const waits: number[] = [];
  const never = (ms: number) => (waits.push(ms), new Promise<never>(() => undefined));
  const t = { ms: 40, probe: 5 };
  await d.read("c", t, never, true, 1000);
  const S = 1000 + STATE_SLOW_HOLD_MS;
  await d.read("c", t, never, true, S - 1);
  await d.read("c", t, never, true, S);
  await d.read("c", t, never, true, S + 1);
  assert.deepEqual(waits, [40, 5, 40, 5], "等满 / 在线慢机短探 / 过期等满 / 重记后短探");
  assert.ok(STATE_SLOW_HOLD_MS < STATE_DOWN_HOLD_MS, "在线慢机的记号比离线的短, 回来了早认出");
  const quick: number[] = [];
  const refuse = (ms: number) => (quick.push(ms), Promise.reject(new Error("hxoa 502")));
  await d.read("q", t, refuse, true, 1000);
  await d.read("q", t, refuse, true, 1001);
  assert.deepEqual(quick, [40, 40], "快错不算慢, 在线照原路等");
  const ok = await d.read("c", t, async () => ({ workspaces: [] }) as never, true, S + 2);
  assert.ok("ok" in ok);
  waits.length = 0;
  await d.read("c", t, never, true, S + 3);
  assert.deepEqual(waits, [40], "读到就清记号, 再超时照原路等满");
});
