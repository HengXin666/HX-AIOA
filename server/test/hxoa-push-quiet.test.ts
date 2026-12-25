import assert from "node:assert/strict";
import { test } from "node:test";
import { HXOA_PLUGIN, HXOA_PUSH_KEEPALIVE_S, HXOA_PUSH_OFFLINE_MS, parseHxoaPush, type CtxGrant } from "@hx-aioa/protocol";
import { relayHxoa } from "../src/ctx/relay";
import { forgetBeats, hxoaWsClosed } from "../src/hxoa/push";
import { HXOA_WS_TAG_PREFIX, PushLive } from "../src/hxoa/push-live";
import type { Attachment } from "../src/sockets";
import { T0, beat, goTime, setup } from "./hxoa-push-harness";

// #1426: 心跳只在变化时推进度卡与 workspace_update, 带保活的心跳按保活间隔判离线, 在线先看读副本 WS
const MIN = 60_000;
const lane = (at: number, state = "working", step = "2/5") => ({ tok: "c3d4", label: "hark", ws: "a1b2", state, last: goTime(at), step, ckpt: "impl: 拆文件" });

async function quiet() {
  const t = await setup();
  const ws = t.connect({ uid: "u_in", member: true }) as unknown as { frames: { t: string }[] };
  const updates = () => ws.frames.filter((f) => f.t === "workspace_update").length;
  const acts = () => t.pdata.filter((p) => p.plugin === HXOA_PLUGIN && p.coll === "activity").length;
  // 进度卡路径每条 lane 先查开着的卡: 数调用次数就是它跑了几次
  let cardRuns = 0;
  const openOf = t.hub.cards.openOf.bind(t.hub.cards);
  t.hub.cards.openOf = (...a: Parameters<typeof openOf>) => (cardRuns++, openOf(...a));
  return { ...t, updates, acts, cardRuns: () => cardRuns };
}

// 假宿主: 按标签存读副本 WS
function fakeHost() {
  const socks = new Map<string, WebSocket[]>();
  return {
    socks,
    acceptWebSocket(ws: WebSocket, tags: string[]) {
      for (const tag of tags) socks.set(tag, [...(socks.get(tag) ?? []), ws]);
    },
    getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [],
  };
}
const relayWs = (conn: string) => ({ readyState: 1, deserializeAttachment: () => ({ hxoa: conn }) }) as unknown as WebSocket & { readyState: number };

test("10 次只有 at 与 last 在走的心跳: 进度卡与 workspace_update 只在第一次; 内容变了再跑", async () => {
  const t = await quiet();
  for (let i = 0; i < 10; i++) {
    const at = T0 + i * MIN;
    assert.equal((await t.send(beat(at, [lane(at)]), at)).status, 200);
  }
  assert.equal(t.cardRuns(), 1, "进度卡只跑第一次");
  assert.equal(t.updates(), 1, "workspace_update 只推一次");
  assert.equal(t.acts(), 1, "活动页只重取一次");
  const at = T0 + 10 * MIN;
  await t.send(beat(at, [lane(at, "working", "3/5")]), at);
  assert.deepEqual([t.cardRuns(), t.updates()], [2, 2], "步骤变了再跑");
  await t.send(beat(at + MIN, [lane(at + MIN, "idle", "3/5")]), at + MIN);
  assert.deepEqual([t.cardRuns(), t.updates()], [3, 3], "状态变了再跑");
});

test("带保活 600 秒的心跳: 保活间隔加 3 分钟内在线, 多 1 毫秒离线; 期间同样的心跳不算回来", async () => {
  const t = await quiet();
  const ka = (at: number) => ({ ...beat(at, [lane(T0)]), keepalive: HXOA_PUSH_KEEPALIVE_S });
  await t.send(ka(T0));
  const edge = T0 + HXOA_PUSH_KEEPALIVE_S * 1000 + HXOA_PUSH_OFFLINE_MS;
  assert.equal(t.hub.live.presence(t.conn, T0 + HXOA_PUSH_OFFLINE_MS + 1), "online", "旧的 3 分钟已过仍在线");
  assert.equal(t.hub.live.presence(t.conn, edge), "online");
  assert.equal(t.hub.live.presence(t.conn, edge + 1), "offline");
  await t.send(ka(T0 + 600_000), T0 + 600_000);
  assert.deepEqual([t.updates(), t.cardRuns()], [1, 1], "保活心跳内容没变, 不当离线后回来");
  await t.send(ka(edge + 600_000 + 1), edge + 600_000 + 1);
  assert.equal(t.updates(), 2, "隔了超过保活加宽限才来, 算回来");
});

test("在线先看读副本 WS: 开着时心跳旧了也在线; 最后一条断开当场离线并广播; 之后来心跳又在线", async () => {
  const t = await quiet();
  const host = fakeHost();
  Object.assign(t.core, { ctx: { host } });
  t.hub.live.wsUp = PushLive.wsProbe(host as never);
  await t.send(beat(T0, [lane(T0)]));
  const [a, b] = [relayWs(t.conn), relayWs(t.conn)];
  host.acceptWebSocket(a, [HXOA_WS_TAG_PREFIX + t.conn]);
  host.acceptWebSocket(b, [HXOA_WS_TAG_PREFIX + t.conn]);
  const stale = T0 + HXOA_PUSH_OFFLINE_MS + 5000;
  assert.equal(t.hub.live.presence(t.conn, stale), "online", "WS 开着, 心跳旧了也在线");
  const spoof = { readyState: 1, deserializeAttachment: () => ({}) } as unknown as WebSocket;
  host.acceptWebSocket(spoof, [HXOA_WS_TAG_PREFIX + "x"]);
  assert.equal(PushLive.wsProbe(host as never)("x"), false, "只有标签, 附件不认这条接入的不算 (设备名可冒用)");
  const att = { device: "ctx", proto: "v1", role: "chat", hxoa: t.conn } as unknown as Attachment;
  a.readyState = 3;
  hxoaWsClosed(t.core, a, att, T0 + 1000);
  assert.equal(t.hub.live.presence(t.conn, T0 + 1000), "online", "还有一条开着");
  assert.equal(t.updates(), 1, "没判离线不广播");
  b.readyState = 3;
  hxoaWsClosed(t.core, b, att, T0 + 1000);
  assert.equal(t.hub.live.presence(t.conn, T0 + 1000), "offline", "心跳还新鲜, 断开当场离线");
  assert.equal((await t.read(T0 + 1000)).online, false);
  assert.deepEqual([t.updates(), t.acts()], [2, 2], "广播 workspace_update 与活动页");
  await t.send(beat(T0 + 2000, [lane(T0)]), T0 + 2000);
  assert.equal(t.hub.live.presence(t.conn, T0 + 2000), "online", "断开后来的心跳算回来");
});

test("relay 连接的 hxoa 参数: 只认颁发人自己的推送接入, 别人的或没带都忽略", async () => {
  const t = await setup();
  const g = (uid: string) => ({ id: "g1", uid }) as CtxGrant;
  assert.deepEqual(relayHxoa(t.core, g("u_pa"), t.conn), { tags: [HXOA_WS_TAG_PREFIX + t.conn], att: { hxoa: t.conn } });
  assert.deepEqual(relayHxoa(t.core, g("u_in"), t.conn), { tags: [] }, "接入归别人");
  assert.deepEqual(relayHxoa(t.core, g("u_pa"), "zzzz"), { tags: [] }, "没登记推送");
  assert.deepEqual(relayHxoa(t.core, g("u_pa"), null), { tags: [] });
});

test("协议: keepalive 是正整数秒, 夹到 [60, 3600], 别的当没带", () => {
  const ka = (v: unknown) => {
    const m = parseHxoaPush({ ...beat(T0), keepalive: v });
    return typeof m !== "string" && m.type === "heartbeat" ? m.keepaliveS : "bad";
  };
  assert.deepEqual([600, 10, 99_999, 1.5, "600", -1, 0, undefined].map(ka), [600, 60, 3600, undefined, undefined, undefined, undefined, undefined]);
});

// #1547: DO 换实例后内存里的心跳指纹没了; 读副本 WS 开着时从附件接上, 内容没变的第一条心跳不再重跑进度卡与 workspace_update
const attWs = (conn: string) => {
  let att: unknown = { hxoa: conn };
  return { readyState: 1, deserializeAttachment: () => att, serializeAttachment: (v: unknown) => void (att = structuredClone(v)) } as unknown as WebSocket;
};

test("#1547 换实例: 读副本 WS 开着时同样的心跳不算变了, 内容变了或隔太久照旧算; 没有 WS 时照旧算变了", async () => {
  const t = await quiet();
  const host = fakeHost();
  Object.assign(t.core, { ctx: { host } });
  host.acceptWebSocket(attWs(t.conn), [HXOA_WS_TAG_PREFIX + t.conn]);
  await t.send(beat(T0, [lane(T0)]), T0);
  assert.deepEqual([t.cardRuns(), t.updates(), t.acts()], [1, 1, 1]);
  forgetBeats();
  await t.send(beat(T0 + MIN, [lane(T0 + MIN)]), T0 + MIN);
  assert.deepEqual([t.cardRuns(), t.updates(), t.acts()], [1, 1, 1], "换实例后同样的心跳不重跑");
  forgetBeats();
  await t.send(beat(T0 + 2 * MIN, [lane(T0 + 2 * MIN, "working", "3/5")]), T0 + 2 * MIN);
  assert.deepEqual([t.cardRuns(), t.updates()], [2, 2], "换实例后内容变了照旧跑");
  forgetBeats();
  const late = T0 + 2 * MIN + HXOA_PUSH_OFFLINE_MS + 1;
  await t.send(beat(late, [lane(late, "working", "3/5")]), late);
  assert.deepEqual([t.cardRuns(), t.updates()], [3, 3], "隔了够判离线的时间才来, 算回来");
  // 没有读副本 WS: 换实例后第一条照旧算变了 (原口径)
  host.socks.clear();
  forgetBeats();
  await t.send(beat(late + MIN, [lane(late + MIN, "working", "3/5")]), late + MIN);
  assert.deepEqual([t.cardRuns(), t.updates()], [4, 4], "没有 WS 附件可接, 照旧算变了");
});
