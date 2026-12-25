import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import type { Project } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { issueOverviewToken, overviewTokenForAgent } from "../src/hxoa/overview-token";
import { HxoaHub } from "../src/hxoa/plugin";
import { handleHxoaPush } from "../src/hxoa/push";
import { BASE as ORIGIN, call, chatCore, memberWho } from "./chat-core";
import { memSql } from "./sql";

// #1355 CF 额度: 令牌事件不再写 p_hengxin666_hxoa_push_audit, 也没有截断 DELETE; 主人的总览令牌带 audit 声明, Agent 的不带

const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN_TOKEN = "hxadm_abcdefgh12345678";
const BASE = "https://h.example";
const WS = "w:team";
const T0 = Date.parse("2026-12-12T01:00:00Z");
const goTime = (ms: number) => new Date(ms).toISOString().replace("Z", "123456Z");
const EVENTS = ["created", "deleted", "connected", "bye", "offline"];

/** 包一层 memSql, 记下每条语句。 */
function spySql() {
  const inner = memSql();
  const log: string[] = [];
  const sql = { exec: (q: string, ...b: unknown[]) => (log.push(q), inner.exec(q, ...b)) } as unknown as SqlStorage;
  return { sql, log };
}

/** 假 hxoad, 只管登记推送 (同 hxoa-push.test.ts)。 */
function fakeHxoad() {
  const f = { push: null as null | { url: string; secret?: string; overview_key?: string } };
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN_TOKEN}`) return Response.json({ ok: false }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.15.0", admin: "aioa", public_url: BASE });
    if (k === "PUT /push") {
      f.push = JSON.parse(String(init?.body));
      return Response.json({ ok: true, push: { has_overview_key: !!f.push?.overview_key } });
    }
    if (k === "GET /state") return Response.json({ ok: true, server: "hxoad/2.15.0", public_url: BASE, workspaces: [{ id: "a1b2", name: "HX-AIOA", path: "/x", workers: true, exec: true, git: true, online: 0, tokens: [] }] });
    if (k === "GET /activity") return Response.json({ now: new Date(T0).toISOString(), agents: [] });
    return Response.json({ ok: false }, { status: 404 });
  };
  return { f, net: net as typeof fetch };
}

async function setup() {
  const { sql, log } = spySql();
  const t = chatCore(["u_pa"], sql);
  const { f, net } = fakeHxoad();
  const hub = new HxoaHub(env, t.sql, "u_owner", net);
  Object.assign(t.core, { l2a: { get: () => hub, on: () => true, aspects: () => [], publish: () => {} } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, "u_pa", "member");
  t.projects.ensureProject({ id: "j:a", workspace: WS, name: "a", access: "invite", status: "active", createdBy: "u_owner", created: 1, ord: 0 } satisfies Project);
  t.projects.joinProject("j:a", "u_pa", "admin");
  const conn = (await hub.of("u_pa").add({ name: "本机", base: BASE, token: ADMIN_TOKEN })).id;
  assert.equal((await call(t.core, MAPPING_ROUTES, memberWho("u_pa"), "PUT", "/api/v1/mappings/j%3Aa", { conn, ws: "a1b2" })).status, 200);
  const send = async (body: unknown, at: number) => {
    const raw = JSON.stringify(body);
    const sig = "sha256=" + createHmac("sha256", f.push?.secret ?? "").update(raw).digest("hex");
    const r = new Request(`${ORIGIN}/api/v1/hxoa/${conn}/push`, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": sig, "X-Hxoa-Event": "token" } });
    const res = await handleHxoaPush(t.core as Core, r, conn, at);
    return (await res.json()) as Record<string, unknown>;
  };
  return { ...t, log, hub, conn, send };
}

const tokenEv = (at: number, event: string, id: string) => ({
  type: "token", at: goTime(at), server: "hxoad/2.15.0", public_url: BASE, event,
  token: { id, workspace: "a1b2", label: "hark", created: goTime(T0), last_seen: "0001-01-01T00:00:00Z", last_ip: "203.0.113.7", ops: 1, bye: false, check: "", home: "", auto: false, pstack: false, paths: [], ro: false },
  workspace: { id: "a1b2", name: "HX-AIOA" },
});

const count = (t: { sql: SqlStorage }) => (t.sql.exec("SELECT COUNT(*) AS n FROM p_hengxin666_hxoa_push_audit").toArray()[0] as { n: number }).n;

test("600 条令牌事件: 不写也不删 p_hengxin666_hxoa_push_audit, 没有带 OFFSET 的 DELETE, 表行数不变; 重放照样挡", async () => {
  const t = await setup();
  const rows0 = count(t);
  const from = t.log.length;
  for (let i = 0; i < 600; i++) {
    const at = T0 + i * 100;
    assert.deepEqual(await t.send(tokenEv(at, EVENTS[i % EVENTS.length]!, `t${i % 37}`), at), { ok: true });
  }
  assert.deepEqual(await t.send(tokenEv(T0 + 599 * 100, EVENTS[599 % EVENTS.length]!, `t${599 % 37}`), T0 + 60_000), { ok: true, ignored: "replay" });
  const during = t.log.slice(from);
  const touching = during.filter((q) => /p_hengxin666_hxoa_push_audit/.test(q));
  console.log(`600 次推送中碰到 p_hengxin666_hxoa_push_audit 的语句: ${touching.length} (共 ${during.length} 条语句)`);
  assert.deepEqual(touching.filter((q) => /^\s*(insert|update|delete)\b/i.test(q)), []);
  assert.deepEqual(during.filter((q) => /^\s*delete\b/i.test(q) && /\boffset\b/i.test(q)), []);
  assert.equal(count(t), rows0);
  assert.equal(rows0, 0);
});

test("总览令牌 audit 声明 (#1355): 主人的列自己的接入, Agent 的没有", async () => {
  const t = await setup();
  const claimsOf = (tok: string) => JSON.parse(Buffer.from(tok.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>;
  assert.deepEqual(claimsOf((await issueOverviewToken(t.hub, "u_pa", T0)).token).audit, [t.conn]);
  const cand = { conn: t.conn, host: "本机", ws: "a1b2", name: "HX-AIOA", path: "/x", online: true };
  const list = { workspaces: [{ key: "k", name: "hx-aioa", profile: "hx-aioa", pick: cand, candidates: [cand] }], order: [], granted: true };
  const agent = claimsOf((await overviewTokenForAgent(t.hub, "g1", list, T0)).token);
  assert.equal("audit" in agent, false);
  assert.deepEqual(agent.hosts, ["h.example"]);
});
