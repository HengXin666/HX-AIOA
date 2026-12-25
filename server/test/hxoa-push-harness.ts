import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { type HxoaAudit, type Mapping, type Project } from "@hx-aioa/protocol";
import type { Core, Principal } from "../src/core";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { readMapped, StatusCache } from "../src/hxoa/mapping-status";
import { HxoaHub } from "../src/hxoa/plugin";
import { handleHxoaPush } from "../src/hxoa/push";
import { PUSH_ROUTES } from "../src/hxoa/push-api";
import { BASE as ORIGIN, call, chatCore, memberWho } from "./chat-core";

// hxoa 推送测试共用的假 hxoad, 建映射与签名发送 (从 hxoa-push.test.ts 拆出, #1426)
export { ORIGIN };
// Workers 才有 timingSafeEqual, 测试里用 node 的补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

export const env = { TOKEN_SECRET: "s3cret" } as never;
export const ADMIN_TOKEN = "hxadm_abcdefgh12345678";
export const BASE = "https://h.example";
export const WS = "w:team";
export const G1 = "1001";
export const T0 = Date.parse("2026-12-12T09:00:00+08:00");
// Go 的 time.Time 序列化带纳秒
export const goTime = (ms: number) => new Date(ms).toISOString().replace("Z", "123456Z");

/** 假 hxoad: 记下 PUT /push 登记的地址与密钥; old 时没有推送接口 (404); calls 记管理接口调用。 */
export function fakeHxoad() {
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

export async function setup(old = false) {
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

export const beat = (at: number, lanes: unknown[] = [], online = ["c3d4"]) => ({
  type: "heartbeat", at: goTime(at), server: "hxoad/2.15.0", public_url: BASE, reach: { last: { ok: true } },
  workspaces: [{ id: "a1b2", name: "HX-AIOA", tokens: 2, online: online.length, online_tokens: online }],
  activity: { agents: lanes.length, working: 0, idle: 0, quiet: 0, lanes },
});
export const tokenEv = (at: number, event: string, id = "c3d4", label = "hark") => ({
  type: "token", at: goTime(at), server: "hxoad/2.15.0", public_url: BASE, event,
  token: { id, workspace: "a1b2", label, created: goTime(T0), last_seen: "0001-01-01T00:00:00Z", last_ip: "203.0.113.7", ops: 1, bye: false, check: "", home: "", auto: false, pstack: false, paths: [], ro: false },
  workspace: { id: "a1b2", name: "HX-AIOA" },
});
