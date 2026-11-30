import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { memSql } from "./sql";

const { parseManifest, trustEscalations, majorBump, newerVersion } = await import("@hx-aioa/protocol");
const { AllowStore } = await import("../src/plugins/allow-store");
const { PluginKernel } = await import("../src/plugins/kernel");
const { Market } = await import("../src/plugins/market");
const { TrustStore } = await import("../src/plugins/trust-store");
const { trustSweep } = await import("../src/plugins/trust");

// 始终信任 (#202): 市场出新版且没提权时自动放行, 提权或大版本拦下并通知一次
const ID = "hengxin666.demo";
const OWNER = "u-owner";
const OFFICIAL = "https://official.test/plugins";
const base = { id: ID, name: "演示", summary: "s", readme: "README.md", prompt: "prompt.md", group: { title: "演示" }, api: "2", engines: { aioa: "^2" }, tenancy: { audience: "all", data: "own" }, permissions: ["push:send"] };

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const manifest = (raw: Record<string, unknown>) => {
  const m = parseManifest(raw);
  if (typeof m === "string") throw new Error(m);
  return m;
};

/** 市场上当前是 cur 这份清单; 返回拉取计数。 */
function stub(state: { cur: Record<string, unknown>; fetches: number }) {
  globalThis.fetch = (async (url: string) => {
    state.fetches++;
    const cur = state.cur;
    if (url === `${OFFICIAL}/index.json`) return new Response(JSON.stringify({ plugins: [{ id: ID, name: cur.name, summary: "s", version: cur.version }] }));
    if (url === `${OFFICIAL}/${ID}/plugin.json`) return new Response(JSON.stringify(cur));
    if (url === `${OFFICIAL}/${ID}/prompt.md`) return new Response("提示词");
    return new Response("", { status: 404 });
  }) as typeof fetch;
}

function setup(version = "1.0.0") {
  const state = { cur: { ...base, version } as Record<string, unknown>, fetches: 0 };
  stub(state);
  const sql = memSql();
  const market = new Market(OFFICIAL, sql);
  const kernel = new PluginKernel(new AllowStore(sql));
  const trust = new TrustStore(sql);
  kernel.put({ meta: { id: ID, version, name: "演示", by: OWNER, at: 1 }, manifest: manifest({ ...base, version }), prompt: "" });
  const notices: string[] = [];
  const core = {
    kernel,
    market,
    trust,
    users: { ownerId: () => OWNER },
    sockets: { clients: () => [], chatSockets: () => [], toV1Clients: () => undefined },
    spaces: { remove: async () => false },
    plugins: { get: () => undefined },
    l2a: { changed: () => undefined },
    chats: { chat: () => ({ title: "系统通知" }), patchChat: () => undefined },
    pipeline: { fromInput: async (input: unknown) => void notices.push(JSON.stringify(input)) },
  };
  return { state, market, kernel, trust, notices, core: core as never };
}

async function publish(s: ReturnType<typeof setup>, cur: Record<string, unknown>) {
  s.state.cur = cur;
  await s.market.refresh();
}

test("提权判断: 新权限, 出网主机, 新服务, 新监听, 新接管, 服务端, Agent 算; 只改端不算", () => {
  const old = manifest({ ...base, version: "1.0.0" });
  const same = (x: Record<string, unknown>) => trustEscalations(old, manifest({ ...base, version: "1.1.0", ...x }));
  assert.deepEqual(same({}), []);
  assert.deepEqual(same({ clients: ["android", "web"], engines: { aioa: "^2", android: ">=100", web: ">=100" } }), []);
  assert.match(same({ permissions: ["push:send", "ui.webview"] })[0]!, /ui.webview/);
  assert.match(same({ optional: { "service:gh.issues": "^1" } })[0]!, /service:gh.issues/);
  assert.match(same({ listens: ["core.message"] })[0]!, /core.message/);
  assert.match(same({ permissions: ["push:send", "core.replace"], contributes: { "core.theme.base": [{ id: `${ID}.dark` }] } }).join(";"), /core.theme.base/);
  assert.ok(same({ agent: { name: "a" } }).includes("新带 Agent"));
  const srv = manifest({ ...base, version: "1.0.0", server: true, permissions: ["net:a.com"] });
  assert.match(trustEscalations(srv, manifest({ ...base, version: "1.1.0", server: true, permissions: ["net:a.com", "net:b.com"] }))[0]!, /net:b.com/);
  assert.ok(majorBump("1.9.0", "2.0.0") && !majorBump("1.0.0", "1.9.9"));
  assert.ok(newerVersion("1.10.0", "1.9.0") && !newerVersion("1.0.0", "1.0.0") && !newerVersion("x", "1.0.0"));
});

test("没有信任项时不拉市场", async () => {
  const s = setup();
  assert.deepEqual(await trustSweep(s.core), []);
  assert.equal(s.state.fetches, 0);
});

test("没提权的新版自动放行, 记审计发通知; 同一版本不再处理", async () => {
  const s = setup();
  s.trust.put({ id: ID, by: OWNER, at: 1 });
  await publish(s, { ...base, version: "1.1.0" });
  const [r] = await trustSweep(s.core);
  assert.equal(r?.result, "allowed");
  assert.equal(s.kernel.get(ID)!.meta.version, "1.1.0");
  assert.equal(s.kernel.get(ID)!.meta.auto, true);
  assert.equal(s.notices.length, 1);
  assert.match(s.notices[0]!, /已自动放行 演示 v1.0.0 → v1.1.0/);
  assert.deepEqual(await trustSweep(s.core), []);
  assert.equal(s.trust.logs(ID).length, 1);
});

test("提权的新版不放行, 通知一次", async () => {
  const s = setup();
  s.trust.put({ id: ID, by: OWNER, at: 1 });
  await publish(s, { ...base, version: "1.2.0", permissions: ["push:send", "ui.webview"] });
  const [r] = await trustSweep(s.core);
  assert.equal(r?.result, "blocked");
  assert.match(r!.why!, /ui.webview/);
  assert.equal(s.kernel.get(ID)!.meta.version, "1.0.0");
  await s.market.refresh();
  assert.deepEqual(await trustSweep(s.core), []);
  assert.equal(s.notices.length, 1);
});

test("大版本默认拦下; 打开含大版本后放行", async () => {
  const s = setup();
  s.trust.put({ id: ID, by: OWNER, at: 1 });
  await publish(s, { ...base, version: "2.0.0" });
  assert.equal((await trustSweep(s.core))[0]?.result, "blocked");
  s.trust.put({ id: ID, by: OWNER, at: 2, major: true });
  assert.equal((await trustSweep(s.core, ID))[0]?.result, "allowed");
  assert.equal(s.kernel.get(ID)!.meta.version, "2.0.0");
});

test("撤销放行后信任项被清掉; 关掉信任就不再放行", async () => {
  const s = setup();
  s.trust.put({ id: ID, by: OWNER, at: 1 });
  s.trust.drop(ID);
  await publish(s, { ...base, version: "1.1.0" });
  assert.deepEqual(await trustSweep(s.core), []);
  assert.equal(s.kernel.get(ID)!.meta.version, "1.0.0");
  s.trust.put({ id: ID, by: OWNER, at: 1 });
  s.kernel.revoke(ID);
  assert.deepEqual(await trustSweep(s.core), []);
  assert.equal(s.trust.get(ID), undefined);
});
