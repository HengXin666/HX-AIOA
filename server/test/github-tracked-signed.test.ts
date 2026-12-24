// hxoad 签名读关注清单 (#1376): GET /api/v1/github/tracked 先于 bearer 分发, 按推送登记逐条验签, 只回命中账号的清单
import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import { GITHUB_PLUGIN, HXOA_PLUGIN, PATH_GITHUB_TRACKED } from "@hx-aioa/protocol";
import { PUBLIC_TABLE, handleHttp } from "../src/api";
import type { Core } from "../src/core";
import { GITHUB_ROUTES } from "../src/github/api";
import { GithubService } from "../src/github/service";
import { HxoaHub } from "../src/hxoa/plugin";
import { ensurePush } from "../src/hxoa/push";
import { chatCore } from "./chat-core";
import { memKv } from "./github-kv";

const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

const OWNER = "u_owner";
const B = "u_in";
const OWNER_TOKEN = "owner-bearer-token-123";
const ADMIN_TOKEN = "hxadm_abcdefgh12345678";
const HXOAD = "https://h.example";
const HUB = "https://hub.test";
const GH_TOKENS: Record<string, string> = { [OWNER]: "ghp_ownerTOKEN0000000000000000000000", [B]: "ghp_memberTOKEN000000000000000000000" };
const NOW = Date.parse("2026-12-24T12:00:00Z");
const URL_TRACKED = `${HUB}${PATH_GITHUB_TRACKED}`;

/** 假 hxoad: 只回 hello 与推送登记, 按接入记下登记给它的密钥。 */
function fakeHxoad() {
  const secrets = new Map<string, string>();
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.31.0", admin: "aioa", public_url: HXOAD });
    if (k === "PUT /push") {
      const body = JSON.parse(String(init?.body)) as { url: string; secret: string };
      secrets.set(body.url.split("/").at(-2) ?? "", body.secret);
      return Response.json({ ok: true, push: { has_overview_key: true } });
    }
    return Response.json({ ok: false }, { status: 404 });
  };
  return { secrets, net: net as typeof fetch };
}

async function setup() {
  const t = chatCore([B]);
  const { secrets, net } = fakeHxoad();
  const env = { TOKEN_SECRET: "s3cret", AUTH_TOKEN: OWNER_TOKEN } as never;
  const hub = new HxoaHub(env, t.sql, OWNER, net);
  const gh = new GithubService(env, t.sql, memKv().storage, { sources: () => [] } as never, () => OWNER);
  const off = new Set<string>();
  Object.assign(t.core, {
    env,
    registry: { keyBySecret: async () => null },
    l2a: {
      get: (id: string) => (id === HXOA_PLUGIN ? hub : id === GITHUB_PLUGIN ? gh : null),
      on: (id: string, u?: string) => !off.has(id) && !off.has(`${id}:${u}`),
      aspects: () => [],
      routes: () => GITHUB_ROUTES,
    },
  });
  const conns: Record<string, string> = {};
  for (const u of [OWNER, B]) {
    conns[u] = (await hub.of(u).add({ name: `本机 ${u}`, base: HXOAD, token: ADMIN_TOKEN })).id;
    await ensurePush(hub, u, conns[u]!, HUB, NOW);
    await gh.secrets.put(u, GH_TOKENS[u]!, `login-${u}`, ["repo"]);
  }
  await gh.of(OWNER).setTracked(["o/main", "o/side"]);
  await gh.of(B).setTracked(["b/only"]);
  const secretOf = (u: string) => secrets.get(conns[u]!)!;
  return { ...t, hub, gh, off, conns, secretOf };
}

const sign = (secret: string, ts: string) => "sha256=" + createHmac("sha256", secret).update(`GET\n/api/v1/github/tracked\n${ts}`).digest("hex");
const tsOf = (ms: number) => String(Math.floor(ms / 1000));

/** 照 hxoad v2.31.0 的请求发 GET; 经 handleHttp 走真实分发, 不带 bearer。 */
async function get(core: Core, h: Record<string, string>) {
  const res = await handleHttp(core, new Request(URL_TRACKED, { headers: h }));
  return { status: res.status, text: await res.text(), cache: res.headers.get("Cache-Control") };
}
const signed = (secret: string, at = Date.now()) => ({ "X-Hxoa-Timestamp": tsOf(at), "X-Hxoa-Signature": sign(secret, tsOf(at)) });

/** 抓请求期间的 console 输出, 核对里面没有密钥与令牌。 */
async function captured<T>(fn: () => Promise<T>): Promise<{ out: T; logs: string }> {
  const lines: string[] = [];
  const keep = { log: console.log, error: console.error, warn: console.warn };
  for (const k of ["log", "error", "warn"] as const) console[k] = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    return { out: await fn(), logs: lines.join("\n") };
  } finally {
    Object.assign(console, keep);
  }
}

test("签名对: 200, 只有 repos 一个键, 是这个账号的关注清单, 不缓存", async () => {
  const t = await setup();
  const r = await get(t.core, signed(t.secretOf(OWNER)));
  assert.equal(r.status, 200, r.text);
  const body = JSON.parse(r.text) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ["repos"]);
  assert.deepEqual(body.repos, ["o/main", "o/side"]);
  assert.equal(r.cache, "no-store");
});

test("两个账号各有一把推送密钥: 各自的签名只读到各自的清单", async () => {
  const t = await setup();
  assert.notEqual(t.secretOf(OWNER), t.secretOf(B));
  assert.deepEqual(JSON.parse((await get(t.core, signed(t.secretOf(B)))).text), { repos: ["b/only"] });
  assert.deepEqual(JSON.parse((await get(t.core, signed(t.secretOf(OWNER)))).text), { repos: ["o/main", "o/side"] });
});

test("签名错, 没签名, 没时间戳, 时间戳 10 分钟前: 一律 401", async () => {
  const t = await setup();
  const ok = signed(t.secretOf(OWNER));
  const ts = ok["X-Hxoa-Timestamp"];
  assert.equal((await get(t.core, { ...ok, "X-Hxoa-Signature": sign("not-the-secret", ts) })).status, 401, "签名错");
  assert.equal((await get(t.core, { ...ok, "X-Hxoa-Signature": sign(t.secretOf(OWNER), String(Number(ts) + 1)) })).status, 401, "签的不是这个时间戳");
  assert.equal((await get(t.core, { "X-Hxoa-Timestamp": ts })).status, 401, "没签名");
  assert.equal((await get(t.core, { "X-Hxoa-Signature": ok["X-Hxoa-Signature"] })).status, 401, "没时间戳");
  assert.equal((await get(t.core, { ...ok, "X-Hxoa-Timestamp": "abc" })).status, 401, "时间戳不是数字");
  assert.equal((await get(t.core, signed(t.secretOf(OWNER), Date.now() - 10 * 60_000))).status, 401, "10 分钟前");
  assert.equal((await get(t.core, signed(t.secretOf(OWNER), Date.now() + 10 * 60_000))).status, 401, "10 分钟后");
  assert.equal((await get(t.core, { Authorization: `Bearer ${OWNER_TOKEN}` })).status, 401, "不认 bearer");
  assert.equal((await get(t.core, signed(t.secretOf(OWNER), Date.now() - 4 * 60_000))).status, 200, "5 分钟内照常");
});

test("GitHub 插件对这个账号没启用: 插件门控 404, 不回清单; 别的账号不受影响", async () => {
  const t = await setup();
  t.off.add(`${GITHUB_PLUGIN}:${B}`);
  const r = await get(t.core, signed(t.secretOf(B)));
  assert.equal(r.status, 404);
  assert.ok(!r.text.includes("b/only"));
  assert.equal((await get(t.core, signed(t.secretOf(OWNER)))).status, 200);
});

test("hxoa 插件没启用或接入已删: 404", async () => {
  const t = await setup();
  t.off.add(`${HXOA_PLUGIN}:${B}`);
  assert.equal((await get(t.core, signed(t.secretOf(B)))).status, 404, "hxoa 对该账号没启用");
  t.off.clear();
  assert.ok(t.hub.of(OWNER).remove(t.conns[OWNER]!));
  assert.equal((await get(t.core, signed(t.secretOf(OWNER)))).status, 404, "接入已删");
  t.off.add(HXOA_PLUGIN);
  assert.equal((await get(t.core, signed(t.secretOf(B)))).status, 404, "hxoa 整体没启用");
});

test("回应与日志里没有推送密钥, GitHub 令牌与 ghp_", async () => {
  const t = await setup();
  const bad = { "X-Hxoa-Timestamp": tsOf(Date.now()), "X-Hxoa-Signature": sign("wrong", tsOf(Date.now())) };
  const { out, logs } = await captured(async () => [await get(t.core, signed(t.secretOf(OWNER))), await get(t.core, signed(t.secretOf(B))), await get(t.core, bad), await get(t.core, {})]);
  const secrets = [t.secretOf(OWNER), t.secretOf(B), GH_TOKENS[OWNER]!, GH_TOKENS[B]!, "ghp_"];
  for (const r of out) for (const s of secrets) assert.ok(!r.text.includes(s), `回应 ${r.status} 不含 ${s.slice(0, 4)}…`);
  for (const s of secrets) assert.ok(!logs.includes(s), `日志不含 ${s.slice(0, 4)}…`);
  for (const r of out) assert.ok(!r.text.includes("sha256="), "回应不回显签名");
});

test("PUT /api/v1/github/tracked (主人 bearer) 照旧进内核表, 改完 GET 读到新清单", async () => {
  const t = await setup();
  assert.equal(PUBLIC_TABLE.find("PUT", PATH_GITHUB_TRACKED), null, "公开表只收 GET");
  assert.equal(PUBLIC_TABLE.find("GET", PATH_GITHUB_TRACKED)?.route.path, PATH_GITHUB_TRACKED);
  const put = await handleHttp(t.core, new Request(URL_TRACKED, { method: "PUT", headers: { Authorization: `Bearer ${OWNER_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ repos: ["o/new"] }) }));
  assert.equal(put.status, 200, await put.clone().text());
  assert.deepEqual(((await put.json()) as { repos: { repo: string }[] }).repos.map((r) => r.repo), ["o/new"]);
  assert.deepEqual(JSON.parse((await get(t.core, signed(t.secretOf(OWNER)))).text), { repos: ["o/new"] });
  const noAuth = await handleHttp(t.core, new Request(URL_TRACKED, { method: "PUT", body: JSON.stringify({ repos: ["x/y"] }) }));
  assert.equal(noAuth.status, 401, "PUT 不带 bearer 照旧 401");
  const del = await handleHttp(t.core, new Request(URL_TRACKED, { method: "DELETE", headers: { Authorization: `Bearer ${OWNER_TOKEN}` } }));
  assert.equal(del.status, 404, "别的方法照旧 404");
});
