import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { HXOA_PUSH_BATCH_MAX, parseHxoaPushBody } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { ApiFail } from "../src/http";
import { forgetCfgTried, handleHxoaPush } from "../src/hxoa/push";
import { PushWorkerCache, hxoaPushViaWorker } from "../src/hxoa/push-worker";
import { ORIGIN, T0, beat, setup, tokenEv } from "./hxoa-push-harness";

// #1994: hxoad 发送端把几秒内的推送合成一个签名体, Hub 按序逐条处理, Worker 逐条吞; 心跳缺保活/合批时补登记
const MIN = 60_000;
const kbeat = (at: number, online = ["c3d4"]) => ({ ...beat(at, [], online), keepalive: 600, batch: 3 });
const batch = (at: number, ...msgs: unknown[]) => ({ type: "batch", at: new Date(at).toISOString(), server: "hxoad/2.31.33", msgs });

/** 真 Hub 前面套 Worker (同 hxoa-push-worker.test.ts), fail 时 Hub 回 500; into 记进了几次主 DO。 */
async function rig() {
  const t = await setup();
  const cache = new PushWorkerCache();
  const into: number[] = [];
  const o = { clock: T0, fail: false };
  const hub = {
    async fetch(req: Request): Promise<Response> {
      into.push(o.clock);
      if (o.fail) return Response.json({ error: "boom" }, { status: 500 });
      try {
        return await handleHxoaPush(t.core as Core, req, t.conn, o.clock);
      } catch (e) {
        if (e instanceof ApiFail) return Response.json({ error: e.message }, { status: e.status });
        throw e;
      }
    },
  };
  const send = async (body: unknown, at: number) => {
    o.clock = at;
    const raw = JSON.stringify(body);
    const sig = "sha256=" + createHmac("sha256", t.f.push!.secret!).update(raw).digest("hex");
    const url = new URL(`${ORIGIN}/api/v1/hxoa/${t.conn}/push`);
    const req = new Request(url, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": sig, "X-Hxoa-Event": (body as { type: string }).type } });
    const res = (await hxoaPushViaWorker(hub, req, url, new Headers(req.headers), cache, at))!;
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const ws = t.connect({ uid: "u_in", member: true }) as unknown as { frames: { t: string }[] };
  const frames = () => ws.frames.filter((f) => f.t === "workspace_update").length;
  return { ...t, o, into, send, frames };
}

test("协议: 单条体即一条; 合批保持顺序; 空, 超长, 嵌套, 坏条拒并指明位置; 心跳 batch 只认 1..10 秒", () => {
  const one = parseHxoaPushBody(tokenEv(T0, "created"));
  assert.ok(typeof one !== "string");
  assert.deepEqual([one.type, one.msgs.length], ["token", 1]);
  const b = parseHxoaPushBody(batch(T0, tokenEv(T0, "created", "a7a8"), tokenEv(T0 + 1, "deleted", "a7a8"), kbeat(T0 + 2)));
  assert.ok(typeof b !== "string");
  assert.deepEqual([b.type, b.msgs.map((m) => (m.type === "token" ? m.event : m.type))], ["batch", ["created", "deleted", "heartbeat"]]);
  assert.equal(b.msgs[2]?.type === "heartbeat" && b.msgs[2].batchS, 3);
  assert.match(String(parseHxoaPushBody(batch(T0))), /^msgs:/);
  assert.match(String(parseHxoaPushBody(batch(T0, ...Array.from({ length: HXOA_PUSH_BATCH_MAX + 1 }, (_, i) => tokenEv(T0 + i, "connected"))))), /^msgs:/);
  assert.match(String(parseHxoaPushBody(batch(T0, tokenEv(T0, "created"), batch(T0)))), /^msgs\[1\]\.type/);
  assert.match(String(parseHxoaPushBody(batch(T0, tokenEv(T0, "created"), { type: "token", at: "x" }))), /^msgs\[1\]\.at/);
  const far = parseHxoaPushBody({ ...kbeat(T0), batch: 11 });
  assert.ok(typeof far !== "string" && far.msgs[0]?.type === "heartbeat" && far.msgs[0].batchS === undefined);
});

test("Hub 按批内顺序逐条生效; 整批重发每条都当重放, 不重复广播; 头与体 type 不一致拒", async () => {
  const t = await setup();
  forgetCfgTried();
  const ws = t.connect({ uid: "u_in", member: true }) as unknown as { frames: { t: string }[] };
  const frames = () => ws.frames.filter((f) => f.t === "workspace_update").length;
  const body = batch(T0 + 2, tokenEv(T0, "created", "a7a8", "claude"), tokenEv(T0 + 1, "deleted", "a7a8", "claude"), kbeat(T0 + 2));
  assert.deepEqual((await t.send(body, T0 + 2)).body, { ok: true });
  assert.equal(t.hub.live.beatAt(t.conn), T0 + 2, "批里的心跳生效");
  const f = frames();
  assert.ok(f >= 2, "名单两次变化与心跳都广播");
  assert.deepEqual((await t.send(body, T0 + 3)).body, { ok: true, ignored: "replay" }, "整批重发 (hxoad 失败重发一次) 都是重放");
  assert.equal(frames(), f, "重放不广播");
  assert.equal((await t.send(body, T0 + 3, { event: "heartbeat" })).status, 400);
});

test("心跳缺保活或合批: 同一把密钥补登记一次 (保活 600, 合批 3), 一小时内不再, 不写库; 换实例再补一次; 带全的不补", async () => {
  const t = await setup();
  forgetCfgTried();
  const puts = () => t.f.calls.filter((c) => c === "PUT /push").length;
  const secret = t.f.push!.secret;
  const row = { ...t.hub.push.get(t.conn)! };
  const n = puts();
  await t.send(beat(T0), T0);
  assert.equal(puts(), n + 1, "缺保活的心跳补登记");
  assert.deepEqual([t.f.push?.secret, (t.f.push as { keepalive?: number }).keepalive, (t.f.push as { batch?: number }).batch], [secret, 600, 3]);
  assert.deepEqual(t.hub.push.get(t.conn), row, "推送登记行没改");
  await t.send({ ...beat(T0 + MIN), keepalive: 600 }, T0 + MIN);
  assert.equal(puts(), n + 1, "一小时内不再补 (旧 hxoad 不认合批, 存下了保活)");
  await t.send(beat(T0 + 62 * MIN), T0 + 62 * MIN);
  assert.equal(puts(), n + 2, "过了一小时再补");
  forgetCfgTried();
  await t.send(kbeat(T0 + 63 * MIN), T0 + 63 * MIN);
  assert.equal(puts(), n + 2, "保活合批都带了不补");
});

test("Worker: 合批里全是能答的 (只动在线点, 没变的心跳) 在 Worker 回 200 不进 Hub; 有一条名单变化整批进 Hub 一次, 心跳一起生效", async () => {
  const r = await rig();
  await r.send(kbeat(T0), T0);
  assert.equal(r.into.length, 1);
  assert.deepEqual((await r.send(batch(T0 + MIN, tokenEv(T0 + MIN - 5, "offline", "c3d4"), tokenEv(T0 + MIN - 4, "connected", "c3d4"), kbeat(T0 + MIN)), T0 + MIN)).body, { ok: true });
  assert.equal(r.into.length, 1, "同拍的掉线/连上与没变的心跳一个 POST, 不进 Hub");
  const f = r.frames();
  assert.deepEqual((await r.send(batch(T0 + 2 * MIN, tokenEv(T0 + 2 * MIN - 2, "created", "a7a8", "claude"), kbeat(T0 + 2 * MIN)), T0 + 2 * MIN)).body, { ok: true });
  assert.equal(r.into.length, 2, "名单变化与同拍心跳合成一次进 Hub");
  assert.equal(r.hub.live.beatAt(r.conn), T0 + 2 * MIN, "心跳随批生效");
  assert.ok(r.frames() > f);
  assert.deepEqual((await r.send(kbeat(T0 + 3 * MIN), T0 + 3 * MIN)).body, { ok: true }, "Worker 记下批里最后一拍心跳的指纹, 下一拍没变照吞");
  assert.equal(r.into.length, 2);
});

test("Worker: 批里只有在线点变了的心跳缓一拍回 429 (hxoad 清指纹下一拍重推); Hub 失败的批重发照进 Hub 只生效一次", async () => {
  const r = await rig();
  await r.send(kbeat(T0), T0);
  assert.equal((await r.send(batch(T0 + MIN, tokenEv(T0 + MIN - 1, "connected", "e5e6", "codex"), kbeat(T0 + MIN, ["c3d4", "e5e6"])), T0 + MIN)).status, 429);
  assert.equal(r.into.length, 1);
  const body = batch(T0 + 2 * MIN, tokenEv(T0 + 2 * MIN - 1, "deleted", "a7a8", "claude"), kbeat(T0 + 2 * MIN, ["c3d4", "e5e6"]));
  r.o.fail = true;
  assert.equal((await r.send(body, T0 + 2 * MIN)).status, 500);
  r.o.fail = false;
  const f = r.frames();
  assert.deepEqual((await r.send(body, T0 + 2 * MIN + 2000)).body, { ok: true }, "Worker 没把失败的批记成已收, 重发进 Hub");
  assert.equal(r.into.length, 3);
  assert.deepEqual(r.hub.live.beatWs(r.conn, T0 + 2 * MIN + 2000), ["a1b2"]);
  const g = r.frames();
  assert.ok(g > f);
  assert.deepEqual((await r.send(body, T0 + 2 * MIN + 4000)).body, { ok: true, ignored: "replay" }, "再来一次是重放");
  assert.equal(r.frames(), g);
});
