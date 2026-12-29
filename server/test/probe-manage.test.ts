import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_PROBE, PATH_PROBE_AUTO, PATH_PROBE_UPDATE, PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { PROBE_ROUTES } from "../src/api-probes";
import type { Core, Principal } from "../src/core";
import { MetricRouter } from "../src/metrics";
import { Registry } from "../src/registry";
import type { Attachment } from "../src/sockets";
import { OWNER_UID, call, memberWho, user } from "./chat-core";
import { memSql } from "./sql";

type FakeWs = WebSocket & { a: Attachment; sent: string[]; closed?: number };

function fakeWs(a: Partial<Attachment>): FakeWs {
  const ws = {
    a: { role: "probe", device: "probe-x", ...a } as Attachment,
    sent: [] as string[],
    closed: undefined as number | undefined,
    deserializeAttachment() {
      return ws.a;
    },
    serializeAttachment(v: Attachment) {
      ws.a = v;
    },
    send(t: string) {
      ws.sent.push(t);
    },
    close(code: number) {
      ws.closed = code;
    },
  };
  return ws as unknown as FakeWs;
}

const host = (subject: string, online = true): HostCard => ({ subject, online, seen: 1, info: { pv: 2 } });
const owner: Principal = { owner: true, user: user(OWNER_UID) };

function setup() {
  const sockets: FakeWs[] = [];
  const sql = memSql();
  const metrics = new MetricRouter(() => sockets, sql);
  const registry = new Registry(memSql());
  // 删除主机顺带闭环铃铛里的主机提醒: 这里没有开着的
  const core = { metrics, registry, users: { ownerId: () => OWNER_UID }, store: { byDedupe: async () => null } } as unknown as Core;
  return { sockets, metrics, registry, core, sql };
}

test("删除主机: 吊销 key, 断开探针且不留离线卡片; 只删这台", async () => {
  const s = setup();
  const { info } = await s.registry.createKey({ name: "探针 nas", scopes: ["probe"], subject: "nas" });
  await s.registry.createKey({ name: "探针 pi", scopes: ["probe"], subject: "pi" });
  const nas = fakeWs({ device: "probe-nas", keyId: info.id, offer: ["nas"], host: host("nas") });
  s.sockets.push(nas);
  s.metrics.offline(host("old", false));
  const path = PATH_PROBE.replace("{id}", "nas");
  assert.equal((await call(s.core, PROBE_ROUTES, memberWho("u2"), "DELETE", path)).status, 403);
  assert.equal((await call(s.core, PROBE_ROUTES, owner, "DELETE", PATH_PROBE.replace("{id}", "nowhere"))).status, 404);
  const ok = await call(s.core, PROBE_ROUTES, owner, "DELETE", path);
  assert.equal(ok.status, 200);
  assert.equal(nas.closed, 4011);
  assert.equal(nas.a.host, undefined);
  assert.equal(s.registry.key(info.id), null);
  assert.deepEqual(s.registry.keys().map((k) => k.subject), ["pi"]);
  // 断开后的离线卡片: host 已摘掉, 不再写库
  s.sockets.length = 0;
  assert.deepEqual(s.metrics.hostsFrame().hosts.map((h) => h.subject), ["old"]);
  // 只剩离线卡片的主机也能删
  assert.equal((await call(s.core, PROBE_ROUTES, owner, "DELETE", PATH_PROBE.replace("{id}", "old"))).status, 200);
  assert.deepEqual(s.metrics.hostsFrame().hosts, []);
});

test("更新探针: 在线才发 probe_update, 离线 409", async () => {
  const s = setup();
  const nas = fakeWs({ device: "probe-nas", offer: ["nas"], host: host("nas") });
  s.sockets.push(nas);
  const ok = await call(s.core, PROBE_ROUTES, owner, "POST", PATH_PROBE_UPDATE.replace("{id}", "nas"));
  assert.equal(ok.status, 200);
  assert.deepEqual(nas.sent.map((t) => JSON.parse(t)), [{ t: "probe_update" }]);
  assert.equal((await call(s.core, PROBE_ROUTES, owner, "POST", PATH_PROBE_UPDATE.replace("{id}", "pi"))).status, 409);
  assert.equal((await call(s.core, PROBE_ROUTES, memberWho("u2"), "POST", PATH_PROBE_UPDATE.replace("{id}", "nas"))).status, 403);
});

test("自动更新: 开着且落后才在上线时发, 隔一段时间才重试; 开关只给主账号, 卡片带 auto", async () => {
  const s = setup();
  const nas = fakeWs({ device: "probe-nas", offer: ["nas"] });
  s.sockets.push(nas);
  const path = PATH_PROBE_AUTO.replace("{id}", "nas");
  const frame = (pv?: number) => ({ t: "host" as const, subject: "nas", info: pv === undefined ? {} : { pv } });
  s.metrics.host(nas, nas.a, frame(PROBE_VERSION - 1));
  assert.deepEqual(nas.sent.filter((t) => JSON.parse(t).t === "probe_update"), [], "没开不发");
  assert.equal((await call(s.core, PROBE_ROUTES, memberWho("u2"), "POST", path, { on: true })).status, 403);
  assert.equal((await call(s.core, PROBE_ROUTES, owner, "POST", path, { on: "x" })).status, 400);
  assert.equal((await call(s.core, PROBE_ROUTES, owner, "POST", PATH_PROBE_AUTO.replace("{id}", "nowhere"), { on: true })).status, 404);
  const on = await call(s.core, PROBE_ROUTES, owner, "POST", path, { on: true });
  assert.equal(on.status, 200);
  assert.equal((on.body as { sent: number }).sent, 1, "刚打开且落后: 当场发一次");
  const updates = () => nas.sent.filter((t) => JSON.parse(t).t === "probe_update").length;
  s.metrics.host(nas, nas.a, frame(PROBE_VERSION - 1));
  assert.equal(updates(), 1, "自检不过以旧版重连: 不马上重发");
  assert.equal(s.metrics.hostsFrame().hosts.find((h) => h.subject === "nas")?.auto, true, "卡片带 auto");
  // 换一个 Router (服务端重启): 开关从库里读回, 上线落后就发
  const again = new MetricRouter(() => s.sockets, s.sql);
  again.host(nas, nas.a, frame(PROBE_VERSION - 1));
  assert.equal(updates(), 2, "重启后上线落后就发");
  again.host(nas, nas.a, frame(PROBE_VERSION));
  again.host(nas, nas.a, frame(undefined));
  assert.equal(updates(), 2, "已是新版或认不了远程更新的不发");
  assert.equal((await call(s.core, PROBE_ROUTES, owner, "POST", path, { on: false })).status, 200);
  assert.equal(s.metrics.hostsFrame().hosts.find((h) => h.subject === "nas")?.auto, undefined, "关掉后卡片不带");
});
