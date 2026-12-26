import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { memSql } from "./sql";

const { parseManifest } = await import("@hx-aioa/protocol");
const { AllowStore } = await import("../src/plugins/allow-store");
const { PluginKernel } = await import("../src/plugins/kernel");
const { Market } = await import("../src/plugins/market");
const { TrustStore } = await import("../src/plugins/trust-store");
const { trustSweep } = await import("../src/plugins/trust");

// 整源信任 (#203): 主人私有源的已放行插件按始终信任处理, 护栏与单个插件完全一样
const ID = "hx.notes";
const OTHER = "hx.board";
const OWNER = "u-owner";
const OFFICIAL = "https://official.test/plugins";
const LINK = "https://github.com/hx/priv";
const PRIV = "https://raw.githubusercontent.com/hx/priv/HEAD";
const SRC = "hx-priv";
const base = { name: "笔记", summary: "s", readme: "README.md", prompt: "prompt.md", group: { title: "笔记" }, api: "2", engines: { aioa: "^2" }, tenancy: { audience: "all", data: "own" }, permissions: ["push:send"] };

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const manifest = (raw: Record<string, unknown>) => {
  const m = parseManifest(raw);
  if (typeof m === "string") throw new Error(m);
  return m;
};

/** 私有仓库: 不带令牌一律 404; 带令牌时给出 cur 里的清单。 */
function stub(state: { cur: Record<string, Record<string, unknown>> }) {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const authed = !!(init?.headers as Record<string, string> | undefined)?.Authorization;
    if (url === `${OFFICIAL}/index.json`) return new Response(JSON.stringify({ plugins: [] }));
    if (!url.startsWith(PRIV) || !authed) return new Response("", { status: 404 });
    const rest = url.slice(PRIV.length + 1);
    if (rest === "index.json") return new Response(JSON.stringify({ plugins: Object.values(state.cur).map((m) => ({ id: m.id, name: m.name, summary: "s", version: m.version })) }));
    const [id, file] = rest.split("/");
    const m = state.cur[id!];
    if (m && file === "plugin.json") return new Response(JSON.stringify(m));
    if (m && file === "prompt.md") return new Response("提示词");
    return new Response("", { status: 404 });
  }) as typeof fetch;
}

async function setup() {
  const state = { cur: { [ID]: { ...base, id: ID, version: "1.0.0" }, [OTHER]: { ...base, id: OTHER, name: "看板", version: "1.0.0" } } as Record<string, Record<string, unknown>> };
  stub(state);
  const sql = memSql();
  const market = new Market(OFFICIAL, sql, async () => "tok");
  await market.addSource(LINK, true);
  const kernel = new PluginKernel(new AllowStore(sql));
  const trust = new TrustStore(sql);
  for (const id of [ID, OTHER]) kernel.put({ meta: { id, version: "1.0.0", name: id, by: OWNER, at: 1, source: SRC, private: true }, manifest: manifest(state.cur[id]!), prompt: "" });
  const notices: string[] = [];
  const core = {
    kernel,
    market,
    trust,
    users: { ownerId: () => OWNER },
    sockets: { clients: () => [], chatSockets: () => [], toV1Clients: () => undefined },
    spaces: { remove: async () => false },
    plugins: { get: () => undefined, list: () => [] },
    l2a: { changed: () => undefined },
    chats: { chat: () => ({ title: "系统通知" }), patchChat: () => undefined },
    pipeline: { fromInput: async (input: unknown) => void notices.push(JSON.stringify(input)) },
  };
  const publish = async (id: string, cur: Record<string, unknown>) => {
    state.cur[id] = { ...base, id, ...cur };
    await market.refresh();
  };
  return { market, kernel, trust, notices, publish, core: core as never };
}

test("整源信任: 私有源的新版没提权就自动放行, 记审计不发消息 (#1743)", async () => {
  const s = await setup();
  assert.ok(s.market.isPrivate(SRC));
  s.trust.putSource(SRC, { by: OWNER, at: 1 });
  await s.publish(ID, { version: "1.1.0" });
  const [r] = await trustSweep(s.core);
  assert.equal(r?.result, "allowed");
  assert.equal(s.kernel.get(ID)!.meta.version, "1.1.0");
  assert.equal(s.trust.get(ID)?.via, SRC);
  assert.equal(s.trust.get(OTHER)?.via, SRC);
  assert.equal(s.notices.length, 0, "放行成功只记审计");
  assert.deepEqual(await trustSweep(s.core), []);
});

test("整源信任的护栏与单个插件一样: 提权拦下, 大版本看开关", async () => {
  const s = await setup();
  s.trust.putSource(SRC, { by: OWNER, at: 1 });
  await s.publish(ID, { version: "1.2.0", permissions: ["push:send", "ui.webview"] });
  await s.publish(OTHER, { name: "看板", version: "2.0.0" });
  const out = await trustSweep(s.core);
  assert.deepEqual(out.map((e) => e.result).sort(), ["blocked", "blocked"]);
  assert.equal(s.kernel.get(ID)!.meta.version, "1.0.0");
  assert.equal(s.kernel.get(OTHER)!.meta.version, "1.0.0");
  // 打开含大版本: 源上的开关带到每个插件; 已处理过的版本清掉重判由打开开关的接口做, 这里换个新版本
  s.trust.putSource(SRC, { by: OWNER, at: 2, major: true });
  await s.publish(OTHER, { name: "看板", version: "2.0.1" });
  assert.equal((await trustSweep(s.core, undefined, SRC)).find((e) => e.id === OTHER)?.result, "allowed");
  assert.equal(s.trust.get(OTHER)?.major, true);
});

test("关掉整源信任: 由它带上的信任一起删, 单独打开的保留", async () => {
  const s = await setup();
  s.trust.put({ id: OTHER, by: OWNER, at: 1 });
  s.trust.putSource(SRC, { by: OWNER, at: 1 });
  await trustSweep(s.core);
  assert.equal(s.trust.get(ID)?.via, SRC);
  assert.equal(s.trust.get(OTHER)?.via, undefined);
  s.trust.dropSource(SRC);
  assert.equal(s.trust.get(ID), undefined);
  assert.ok(s.trust.get(OTHER));
  await s.publish(ID, { version: "1.1.0" });
  await trustSweep(s.core);
  assert.equal(s.kernel.get(ID)!.meta.version, "1.0.0");
});

test("源不再是私有源 (被移除) 时整源信任失效", async () => {
  const s = await setup();
  s.trust.putSource(SRC, { by: OWNER, at: 1 });
  s.market.removeSource(SRC);
  await trustSweep(s.core);
  assert.equal(s.trust.source(SRC), undefined);
  assert.equal(s.trust.get(ID), undefined);
});
