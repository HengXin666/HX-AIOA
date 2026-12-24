import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import { HXOA_PLUGIN, HXOA_PUSH_OFFLINE_MS, parseHxoaPush, presenceOf, type HxoaAudit, type Mapping, type Project } from "@hx-aioa/protocol";
import type { Core, Principal } from "../src/core";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { readMapped, StatusCache } from "../src/hxoa/mapping-status";
import { HxoaHub } from "../src/hxoa/plugin";
import { ensurePush, handleHxoaPush } from "../src/hxoa/push";
import { PUSH_ROUTES } from "../src/hxoa/push-api";
import { issueOverviewToken, OVERVIEW_TOKEN_ROUTES, overviewTokenForAgent } from "../src/hxoa/overview-token";
import { PUSH_FORGET_MS } from "../src/hxoa/push-live";
import { BASE as ORIGIN, call, chatCore, memberWho } from "./chat-core";

// Workers 才有 timingSafeEqual, 测试里用 node 的补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN_TOKEN = "hxadm_abcdefgh12345678";
const BASE = "https://h.example";
const WS = "w:team";
const G1 = "1001";
const T0 = Date.parse("2026-12-12T09:00:00+08:00");
// Go 的 time.Time 序列化带纳秒
const goTime = (ms: number) => new Date(ms).toISOString().replace("Z", "123456Z");

/** 假 hxoad: 记下 PUT /push 登记的地址与密钥; old 时没有推送接口 (404); calls 记管理接口调用。 */
function fakeHxoad() {
  const f = { old: false, down: false, noOv: false, calls: [] as string[], push: null as null | { url: string; secret?: string; every?: number; overview_key?: string; overview_origins?: string[] } };
  const tok = (id: string, label: string) => ({ id, label, online: true, ops: 3, worker: { exists: true, branch: `hxoa/${label}-${id}` } });
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (f.down) throw new TypeError("fetch failed");
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN_TOKEN}`) return Response.json({ ok: false }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${new URL(String(input)).pathname.replace("/v1/admin", "")}`;
    f.calls.push(k);
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.15.0", admin: "aioa", public_url: BASE });
    if (k === "PUT /push") {
      if (f.old) return new Response("404 page not found", { status: 404 });
      f.push = JSON.parse(String(init?.body));
      // v2.30.12 起回应里有 has_overview_key (#1115 P2); noOv 模拟老 hxoad
      return Response.json(f.noOv ? { ok: true } : { ok: true, push: { has_overview_key: !!f.push?.overview_key } });
    }
    if (k === "GET /state")
      return Response.json({ ok: true, server: "hxoad/2.15.0", public_url: BASE, workspaces: [{ id: "a1b2", name: "HX-AIOA", path: "/x", workers: true, exec: true, git: true, online: 2, tokens: [tok("c3d4", "hark"), tok("e5e6", "codex")] }] });
    if (k === "GET /activity") return Response.json({ now: new Date(T0).toISOString(), agents: [] });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return { f, net: net as typeof fetch };
}

async function setup(old = false) {
  const t = chatCore(["u_pa", "u_in"]);
  const { f, net } = fakeHxoad();
  f.old = old;
  const hub = new HxoaHub(env, t.sql, "u_owner", net);
  // 活动页的 pdata_sync (#1189) 经内核事件记下
  const pdata: { plugin: string; coll: string }[] = [];
  Object.assign(t.core, { l2a: { get: () => hub, on: () => true, aspects: () => [], publish: (_u: string, _ev: string, p: { plugin: string; coll: string }) => void pdata.push(p) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject({ id: "j:a", workspace: WS, name: "a", access: "invite", status: "active", createdBy: "u_owner", created: 1, ord: 0 } satisfies Project);
  t.projects.joinProject("j:a", "u_pa", "admin");
  t.projects.joinProject("j:a", "u_in", "member");
  t.projects.place(G1, "j:a", 0);
  t.chats.patchChat(G1, { title: G1 });
  const conn = (await hub.of("u_pa").add({ name: "本机", base: BASE, token: ADMIN_TOKEN })).id;
  const req = async (uid: string, method: string, path: string, body?: unknown, routes = MAPPING_ROUTES, who: Principal = memberWho(uid)) => {
    try {
      return await call(t.core, routes, who, method, `/api/v1${path}`, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } as Record<string, unknown> };
      throw e;
    }
  };
  assert.equal((await req("u_pa", "PUT", "/mappings/j%3Aa", { conn, ws: "a1b2" })).status, 200);
  Object.assign(hub, { status: new StatusCache(0) });
  const m = hub.mappings.get({ kind: "project", id: "j:a" }) as Mapping;
  // 假签名器: 用 hxoad 收到的密钥签原始请求体, 同 hxoa 的 PushSign
  const send = async (body: unknown, at = T0, o: { secret?: string; sig?: string; event?: string } = {}) => {
    const raw = JSON.stringify(body);
    const sig = o.sig ?? "sha256=" + createHmac("sha256", o.secret ?? f.push?.secret ?? "").update(raw).digest("hex");
    const r = new Request(`${ORIGIN}/api/v1/hxoa/${conn}/push`, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": sig, "X-Hxoa-Event": o.event ?? (body as { type: string }).type } });
    try {
      const res = await handleHxoaPush(t.core as Core, r, conn, at);
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } };
      throw e;
    }
  };
  const read = (now: number) => readMapped(hub, m, ORIGIN, now);
  const audit = async (uid: string, q = "") => (await req(uid, "GET", `/hxoa/${conn}/audit${q}`, undefined, PUSH_ROUTES)) as { status: number; body: HxoaAudit & Record<string, unknown> };
  return { ...t, f, hub, conn, m, req, send, read, audit, pdata };
}

const beat = (at: number, lanes: unknown[] = [], online = ["c3d4"]) => ({
  type: "heartbeat", at: goTime(at), server: "hxoad/2.15.0", public_url: BASE, reach: { last: { ok: true } },
  workspaces: [{ id: "a1b2", name: "HX-AIOA", tokens: 2, online: online.length, online_tokens: online }],
  activity: { agents: lanes.length, working: 0, idle: 0, quiet: 0, lanes },
});
const tokenEv = (at: number, event: string, id = "c3d4", label = "hark") => ({
  type: "token", at: goTime(at), server: "hxoad/2.15.0", public_url: BASE, event,
  token: { id, workspace: "a1b2", label, created: goTime(T0), last_seen: "0001-01-01T00:00:00Z", last_ip: "203.0.113.7", ops: 1, bye: false, check: "", home: "", auto: false, pstack: false, paths: [], ro: false },
  workspace: { id: "a1b2", name: "HX-AIOA" },
});

test("建映射时登记推送: 地址带接入 id, 每个接入一把 64 位十六进制密钥, 一分钟一次; 读接口都不含密钥", async () => {
  const t = await setup();
  assert.deepEqual(t.f.calls.filter((c) => c === "PUT /push").length, 1);
  assert.equal(t.f.push?.url, `${ORIGIN}/api/v1/hxoa/${t.conn}/push`);
  assert.match(t.f.push?.secret ?? "", /^[0-9a-f]{64}$/);
  assert.equal(t.f.push?.every, 60);
  const row = t.hub.push.get(t.conn)!;
  assert.equal(row.state, "on");
  assert.notEqual(row.secret, t.f.push?.secret, "落库的是密文");
  const a = await t.audit("u_pa");
  assert.equal(a.status, 200);
  assert.equal(a.body.push.state, "on");
  const ws = await t.req("u_in", "GET", `/chats/${G1}/workspace`);
  for (const body of [a.body, ws.body]) assert.equal(JSON.stringify(body).includes(t.f.push!.secret!), false);
  await ensurePush(t.hub, "u_pa", t.conn, ORIGIN, Date.now(), true);
  assert.equal(t.f.calls.filter((c) => c === "PUT /push").length, 1, "已登记的不重复登记 (同一接入再建映射时)");
});

test("验签: 签名对 200; 签名错, 密钥错, 改过请求体, 没签名 401; 事件头与 type 不一致 400; 不认识的接入 404", async () => {
  const t = await setup();
  assert.deepEqual((await t.send(beat(T0))).body, { ok: true });
  assert.equal((await t.send(beat(T0 + 1000), T0 + 1000, { secret: "x".repeat(64) })).status, 401);
  assert.equal((await t.send(beat(T0 + 1000), T0 + 1000, { sig: "sha256=" + "0".repeat(64) })).status, 401);
  assert.equal((await t.send(beat(T0 + 1000), T0 + 1000, { sig: "" })).status, 401);
  const good = "sha256=" + createHmac("sha256", t.f.push!.secret!).update(JSON.stringify(beat(T0 + 1000))).digest("hex");
  assert.equal((await t.send(beat(T0 + 2000), T0 + 2000, { sig: good })).status, 401, "签名对的是另一个请求体");
  assert.equal((await t.send(beat(T0 + 3000), T0 + 3000, { event: "token" })).status, 400);
  assert.equal((await t.send({ type: "nope", at: goTime(T0 + 4000) }, T0 + 4000)).status, 400);
  const r = new Request(`${ORIGIN}/api/v1/hxoa/zzzz/push`, { method: "POST", body: "{}" });
  assert.equal((await handleHxoaPush(t.core as Core, r, "zzzz", T0)).status, 404);
});

test("重放: 同一心跳再来, 更早的, 离服务端时间超过 5 分钟的都回 200 但不生效; 令牌事件按 (at, 事件, 令牌) 去重", async () => {
  const t = await setup();
  assert.deepEqual((await t.send(beat(T0))).body, { ok: true });
  assert.deepEqual((await t.send(beat(T0), T0 + 60_000)).body, { ok: true, ignored: "replay" });
  assert.equal(t.hub.live.beatAt(t.conn), T0, "重放不刷新心跳");
  assert.deepEqual((await t.send(beat(T0 - 1000), T0 + 60_000)).body, { ok: true, ignored: "replay" });
  assert.deepEqual((await t.send(beat(T0 + 60_000), T0 + 60_000 + 301_000)).body, { ok: true, ignored: "replay" }, "旧请求体隔很久再投");
  assert.deepEqual((await t.send(tokenEv(T0, "connected"))).body, { ok: true });
  assert.deepEqual((await t.send(tokenEv(T0, "connected"), T0 + 5000)).body, { ok: true, ignored: "replay" });
  assert.deepEqual((await t.send(tokenEv(T0 + 1000, "connected"), T0 + 1000 + 301_000)).body, { ok: true, ignored: "replay" }, "令牌事件同样挡离服务端太远的");
  // #1355: 令牌事件不再落库, 去重只在内存
  assert.equal((await t.audit("u_pa")).body.events.length, 0);
});

test("推送新鲜时读状态用推送, 不打 hxoad; 名单取最近一次轮询; 令牌事件改名单与在线", async () => {
  const t = await setup();
  await t.send(beat(T0, [{ tok: "c3d4", label: "hark", agent: "impl", ws: "a1b2", state: "idle", last: goTime(T0 - 5000), step: "3/3", ckpt: "ship: PR 开了" }]));
  const first = await t.read(T0 + 1000);
  assert.ok(t.f.calls.includes("GET /state"), "第一次没有名单, 轮询一次");
  assert.deepEqual(first.agents.map((a) => a.tok), ["c3d4", "e5e6"]);
  const before = t.f.calls.length;
  const s = await t.read(T0 + 2000);
  assert.equal(t.f.calls.length, before, "有名单后不再打 hxoad");
  assert.equal(s.online, true);
  assert.equal(s.checkedAt, T0);
  const hark = s.agents[0]!;
  assert.deepEqual([hark.name, hark.state, hark.planStep, hark.planTotal, hark.branch, hark.online, hark.last], ["hark", "ended", 3, 3, "hxoa/hark-c3d4", true, T0 - 5000]);
  assert.deepEqual([hark.ckpt?.phase, hark.ckpt?.decision], ["ship", "PR 开了"]);
  assert.equal(s.agents[1]!.online, false);
  await t.send(tokenEv(T0 + 3000, "bye"), T0 + 3000);
  await t.send(tokenEv(T0 + 3000, "connected", "e5e6", "codex"), T0 + 3000);
  await t.send(tokenEv(T0 + 3000, "created", "a7a8", "claude"), T0 + 3000);
  await t.send(tokenEv(T0 + 3000, "deleted", "c3d4"), T0 + 3000);
  const after = await t.read(T0 + 4000);
  assert.deepEqual(after.agents.map((a) => [a.tok, a.name, a.online]), [["e5e6", "codex", true], ["a7a8", "claude", false]]);
  assert.equal(t.f.calls.length, before);
});

test("3 分钟没心跳就离线, 不打 hxoad (注入时钟); 断了 10 分钟以上忘掉推送, 回到轮询", async () => {
  const t = await setup();
  await t.send(beat(T0));
  await t.read(T0 + 1000);
  const before = t.f.calls.length;
  assert.equal((await t.read(T0 + HXOA_PUSH_OFFLINE_MS)).online, true, "正好 3 分钟还算在线");
  const off = await t.read(T0 + HXOA_PUSH_OFFLINE_MS + 1);
  assert.deepEqual([off.online, off.agents.length], [false, 0]);
  assert.equal(t.f.calls.length, before, "离线判定不靠轮询");
  t.f.down = true;
  const back = await t.read(T0 + PUSH_FORGET_MS + 1);
  assert.equal(back.online, false);
  assert.ok(t.f.calls.length === before, "hxoad 连不上时 fetch 直接抛, 不记调用");
  t.f.down = false;
  assert.equal((await t.read(T0 + PUSH_FORGET_MS + 2)).online, true, "忘掉推送后照旧轮询");
  assert.ok(t.f.calls.length > before);
});

test("老 hxoad 没有推送接口: 登记记 old, 照旧轮询; 删掉最后一条映射时关推送", async () => {
  const old = await setup(true);
  assert.equal(old.hub.push.get(old.conn)?.state, "old");
  const n = old.f.calls.length;
  assert.equal((await old.read(Date.now())).online, true);
  assert.ok(old.f.calls.slice(n).includes("GET /state"));
  assert.equal(old.f.calls.slice(n).includes("PUT /push"), false, "一天内不重试");
  assert.equal((await old.audit("u_pa")).body.push.state, "old");

  const t = await setup();
  assert.equal((await t.req("u_pa", "DELETE", "/mappings/j%3Aa")).status, 200);
  assert.deepEqual(t.f.push, { url: "" });
  assert.equal(t.hub.push.get(t.conn), null);
  assert.equal((await t.send(beat(Date.now()), Date.now(), { secret: "x".repeat(64) })).status, 404, "关了以后不再收");
});

test("审计 (冻结表, #1355): 推送不再记; 之前的历史新的在前, 分页; 只有接入主人能读, 别人 404, Agent 的 key 403; 删账号一起清", async () => {
  const t = await setup();
  for (const [i, ev] of ["created", "connected", "bye", "offline", "deleted"].entries()) assert.deepEqual((await t.send(tokenEv(T0 + i * 1000, ev), T0 + i * 1000)).body, { ok: true });
  const n = () => (t.sql.exec("SELECT COUNT(*) AS n FROM hxoa_push_audit").toArray()[0] as { n: number }).n;
  assert.equal(n(), 0, "推送不写审计表");
  // 模拟 #1355 前留下的历史
  for (const [i, ev] of ["created", "connected", "bye", "offline", "deleted"].entries())
    t.sql.exec("INSERT INTO hxoa_push_audit (conn, u, at, got, event, tok, label, ws, ws_name, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", t.conn, "u_pa", T0 + i * 1000, T0 + i * 1000, ev, "c3d4", "hark", "a1b2", "HX-AIOA", "203.0.113.7");
  const p1 = await t.audit("u_pa", "?limit=2");
  assert.equal(p1.status, 200);
  assert.deepEqual([p1.body.frozen, p1.body.direct], [true, "/v1/overview/audit"]);
  assert.deepEqual(p1.body.events.map((e) => e.event), ["deleted", "offline"]);
  assert.equal(p1.body.more, true);
  assert.deepEqual([p1.body.events[0]!.tok, p1.body.events[0]!.label, p1.body.events[0]!.ip, p1.body.events[0]!.wsName], ["c3d4", "hark", "203.0.113.7", "HX-AIOA"]);
  const p2 = await t.audit("u_pa", `?limit=2&before=${p1.body.events[1]!.id}`);
  assert.deepEqual(p2.body.events.map((e) => e.event), ["bye", "connected"]);
  assert.equal((await t.audit("u_in")).status, 404);
  const agent = await t.req("u_pa", "GET", `/hxoa/${t.conn}/audit`, undefined, PUSH_ROUTES, { owner: false, key: { id: "k1", scopes: [], channels: [] } } as never);
  assert.equal(agent.status, 403);
  assert.ok(t.hub.push.purge("u_pa") >= 6);
  assert.equal(t.hub.push.get(t.conn), null);
});

test("协议: Go 纳秒时间与零值, 心跳的 step / ckpt 拆开, 未知 type 与事件拒收; presenceOf 三态", () => {
  const b = parseHxoaPush(beat(T0, [{ tok: "c3d4", label: "hark", ws: "a1b2", state: "working", last: "0001-01-01T00:00:00Z", step: "9/5", ckpt: "impl" }]));
  if (typeof b === "string" || b.type !== "heartbeat") return assert.fail(String(b));
  assert.equal(b.at, T0);
  assert.deepEqual(b.lanes[0], { tok: "c3d4", label: "hark", ws: "a1b2", state: "working", step: { done: 5, total: 5 }, ckpt: { phase: "impl", decision: "" } });
  assert.equal(parseHxoaPush({ ...tokenEv(T0, "created"), event: "renamed" }), "event: 只能是 created / deleted / connected / bye / offline");
  assert.equal(parseHxoaPush({ type: "heartbeat", at: "昨天" }), "at: 要是 RFC 3339 时间");
  assert.equal(parseHxoaPush({ ...tokenEv(T0, "created"), token: { id: "" } }), "token.id: 要是非空字符串");
  assert.deepEqual([presenceOf(undefined, T0), presenceOf(T0, T0 + HXOA_PUSH_OFFLINE_MS), presenceOf(T0, T0 + HXOA_PUSH_OFFLINE_MS + 1)], ["unknown", "online", "offline"]);
});

test("心跳带 step_title 时 lane 带步骤名, 此刻进度写第几步 · 步骤名 (#879)", async () => {
  const { PushLive } = await import("../src/hxoa/push-live");
  const at = Date.now();
  const raw = { type: "heartbeat", at: new Date(at).toISOString(), server: "hxoad/2.31.0", public_url: BASE, workspaces: [{ id: WS, name: "t", tokens: 1, online: 1, online_tokens: ["t1"] }], activity: { agents: 1, working: 1, idle: 0, quiet: 0, lanes: [{ tok: "t1", label: "a", ws: WS, state: "working", last: new Date(at).toISOString(), step: "2/7", step_title: "对齐插件首页呈现", ckpt: "step: start" }] } };
  const msg = parseHxoaPush(raw);
  assert.ok(typeof msg !== "string" && msg.type === "heartbeat", String(msg));
  if (typeof msg === "string" || msg.type !== "heartbeat") return;
  assert.equal(msg.lanes[0]?.stepTitle, "对齐插件首页呈现");
  const old = parseHxoaPush({ ...raw, activity: { ...raw.activity, lanes: [{ ...raw.activity.lanes[0], step_title: undefined }] } });
  assert.ok(typeof old !== "string" && old.type === "heartbeat" && old.lanes[0]?.stepTitle === undefined, "旧 hxoad 不带也能解析");
  const live = new PushLive();
  live.heartbeat("c1", msg, at);
  assert.equal(live.lane("c1", "t1", at)?.title, "对齐插件首页呈现", "心跳自带名字时不靠轮询缓存");
});

test("总览令牌 (#1115 P2): 登记推送时把 Ed25519 公钥与来源交给 hxoad; 令牌按 hxoad 的格式签, 公钥验得过, 只给接入主人, 只列交过公钥的主机", async () => {
  const t = await setup();
  const pub = t.f.push?.overview_key ?? "";
  assert.match(pub, /^[A-Za-z0-9+/]{43}=$/);
  assert.deepEqual(t.f.push?.overview_origins, [new URL(ORIGIN).origin]);
  assert.equal(t.hub.push.get(t.conn)?.ov, 1);
  const r = await issueOverviewToken(t.hub, "u_pa", T0);
  assert.deepEqual(r.hosts, [{ conn: t.conn, name: "本机", base: BASE }]);
  assert.equal(r.exp, T0 + 86_400_000);
  const [p, body, sig] = r.token.split(".");
  assert.equal(p, "hxov1");
  const claims = JSON.parse(Buffer.from(body ?? "", "base64url").toString());
  assert.deepEqual({ ...claims, jti: "x" }, { v: 1, acct: "u_pa", spaces: ["*"], hosts: ["h.example"], audit: [t.conn], iat: T0 / 1000, exp: T0 / 1000 + 86_400, jti: "x" });
  const { createPublicKey, verify } = await import("node:crypto");
  const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(pub, "base64")]), format: "der", type: "spki" });
  assert.ok(verify(null, Buffer.from(`hxov1.${body}`), key, Buffer.from(sig ?? "", "base64url")));
  // 管理令牌不进令牌, 回应里也没有
  assert.ok(!JSON.stringify(r).includes(ADMIN_TOKEN));
  // 别的账号没有自己的接入: 令牌不列任何主机
  assert.deepEqual((await issueOverviewToken(t.hub, "u_in", T0)).hosts, []);
  // 同一把密钥: 再取一次公钥不变
  assert.equal(await t.hub.ovKeys.pub(), pub);
  // 走接口: 登录的人拿得到, 不必是群成员
  const res = await t.req("u_pa", "GET", "/overview/token", undefined, OVERVIEW_TOKEN_ROUTES);
  assert.equal(res.status, 200);
});

test("总览令牌: 老 hxoad 不认总览公钥时记 ov=0, 10 分钟内不重登记, 过后再登记, 升级后补上", async () => {
  const t = await setup();
  t.f.noOv = true;
  t.hub.push.markOv(t.conn, false);
  const n = () => t.f.calls.filter((c) => c === "PUT /push").length;
  const before = n();
  const tried = t.hub.push.get(t.conn)?.tried ?? 0;
  await ensurePush(t.hub, "u_pa", t.conn, ORIGIN, tried + 60_000);
  assert.equal(n(), before);
  await ensurePush(t.hub, "u_pa", t.conn, ORIGIN, tried + 700_000);
  assert.equal(n(), before + 1);
  assert.equal(t.hub.push.get(t.conn)?.ov, 0);
  assert.deepEqual((await issueOverviewToken(t.hub, "u_pa", T0)).hosts, []);
  t.f.noOv = false;
  await ensurePush(t.hub, "u_pa", t.conn, ORIGIN, tried + 1_400_000);
  assert.equal(t.hub.push.get(t.conn)?.ov, 1);
  await ensurePush(t.hub, "u_pa", t.conn, ORIGIN, tried + 3_000_000);
  assert.equal(n(), before + 2);
});

test("总览公钥 (#1115): 之前登记的接入 (ov=0) 收到心跳时补登记一次, 不等有人打开群; 10 分钟内的心跳不重复登记", async () => {
  const t = await setup();
  t.hub.push.markOv(t.conn, false);
  const n = () => t.f.calls.filter((c) => c === "PUT /push").length;
  const before = n();
  const tried = t.hub.push.get(t.conn)?.tried ?? 0;
  const at = tried + 700_000;
  assert.equal((await t.send(beat(at), at)).status, 200);
  assert.equal(n(), before + 1);
  assert.equal(t.hub.push.get(t.conn)?.ov, 1);
  assert.ok(t.f.push?.overview_key);
  assert.equal((await t.send(beat(at + 60_000), at + 60_000)).status, 200);
  assert.equal(n(), before + 1);
});

test("外接令牌取总览令牌 (#1115): 只含它能用的工作区名, 只列交过公钥的主机, 1 小时, acct 记 ctx:<id>", async () => {
  const t = await setup();
  const cand = { conn: t.conn, host: "本机", ws: "a1b2", name: "HX-AIOA", path: "/x", online: true };
  const list = { workspaces: [{ key: "k", name: "hx-aioa", profile: "hx-aioa", pick: cand, candidates: [cand, { ...cand, conn: "nope", name: "HX-AIOA" }] }], order: [], granted: true };
  const r = await overviewTokenForAgent(t.hub, "g1", list, T0);
  assert.deepEqual(r.hosts, [{ conn: t.conn, name: "本机", base: BASE }]);
  assert.equal(r.exp, T0 + 3_600_000);
  const claims = JSON.parse(Buffer.from(r.token.split(".")[1] ?? "", "base64url").toString());
  assert.deepEqual([claims.acct, claims.spaces, claims.hosts, claims.exp - claims.iat], ["ctx:g1", ["HX-AIOA"], ["h.example"], 3600]);
  assert.deepEqual((await overviewTokenForAgent(t.hub, "g2", { workspaces: [], order: [], granted: false }, T0)).hosts, []);
  const withRooms = await overviewTokenForAgent(t.hub, "g3", list, T0, ["插件开发"]);
  assert.deepEqual(JSON.parse(Buffer.from(withRooms.token.split(".")[1] ?? "", "base64url").toString()).spaces, ["HX-AIOA", "插件开发"]);
});

test("总览转发 (#1115 P3): 推给交过公钥的 hxoad, 带推送密钥签名与 at; 状态没变 1 分钟内不重复推", async () => {
  const t = await setup();
  const { forwardOverview } = await import("../src/hxoa/overview-forward");
  const got: { url: string; sig: string; body: string }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    if (!url.endsWith("/v1/overview/events")) return real(u as string, init);
    got.push({ url, sig: new Headers(init?.headers).get("X-Hxoa-Signature") ?? "", body: new TextDecoder().decode(init?.body as Uint8Array) });
    return new Response('{"ok":true,"taken":1}');
  }) as typeof fetch;
  try {
    const ev = { id: "ext:ctx:g1", label: "青蘅", space: "100013", state: "working" as const, at: new Date(T0).toISOString() };
    assert.equal(await forwardOverview(t.hub, [ev], T0), 1);
    assert.equal(got.length, 1);
    assert.equal(got[0]!.url, `${BASE}/v1/overview/events`);
    assert.match(got[0]!.sig, /^sha256=[0-9a-f]{64}$/);
    assert.equal(JSON.parse(got[0]!.body).events[0].id, "ext:ctx:g1");
    assert.equal(await forwardOverview(t.hub, [ev], T0 + 30_000), 0);
    assert.equal(await forwardOverview(t.hub, [{ ...ev, state: "idle" }], T0 + 31_000), 1);
    t.hub.push.markOv(t.conn, false);
    assert.equal(await forwardOverview(t.hub, [{ ...ev, state: "working" }], T0 + 200_000), 0);
  } finally {
    globalThis.fetch = real;
  }
});

// #1169: 群信息 "工作区" 段不再每 8 秒问, hxoad 推来的在线与进度有变化时 Hub 推 workspace_update 帧
test("心跳内容变了, 令牌事件, 离线后又来心跳才推 workspace_update; 同样的心跳不推", async () => {
  const t = await setup();
  const ws = t.connect({ uid: "u_in", member: true }) as unknown as { frames: { t: string; conn?: string }[] };
  const n = () => ws.frames.filter((f) => f.t === "workspace_update").length;
  await t.send(beat(T0, [], ["c3d4", "e5f6"]));
  assert.equal(n(), 1);
  assert.deepEqual(ws.frames.at(-1), { t: "workspace_update", conn: t.conn });
  const acts = () => t.pdata.filter((p) => p.plugin === HXOA_PLUGIN && p.coll === "activity").length;
  assert.equal(acts(), 1, "活动页跟着重取 (#1189)");
  await t.send(beat(T0 + 60_000, [], ["c3d4", "e5f6"]), T0 + 60_000);
  assert.equal(n(), 1, "只有 at 变了不推");
  assert.equal(acts(), 1, "活动页也不重取");
  await t.send(beat(T0 + 120_000, [], ["c3d4"]), T0 + 120_000);
  assert.equal(n(), 2, "在线的令牌变了");
  await t.send(tokenEv(T0 + 130_000, "connected", "e5f6"), T0 + 130_000);
  assert.equal(n(), 3, "令牌事件");
  const late = T0 + 120_000 + HXOA_PUSH_OFFLINE_MS + 1000;
  await t.send(beat(late, [], ["c3d4"]), late);
  assert.equal(n(), 4, "隔了够判离线的时间又来心跳");
});
