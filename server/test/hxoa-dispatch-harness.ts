import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  CLOUD_AGENT_PLUGIN,
  GITHUB_PLUGIN,
  HXOA_PLUGIN,
  PROGRESS_DEDUPE_PREFIX,
  ctxSourceId,
  type CtxGrantIssued,
  type Envelope,
  type EventEnvelope,
  type Mapping,
  type Project,
} from "@hx-aioa/protocol";
import { CloudAgentHub } from "../src/cloud-agent/plugin";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { SESSION_TARGET_ASPECTS } from "../src/cloud-agent/session-target";
import type { Core } from "../src/core";
import type { GrantAdvices } from "../src/ctx/grant-points";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { emitPr } from "../src/github/vcs-points";
import { ApiFail } from "../src/http";
import { CARD_ASPECTS } from "../src/hxoa/cards";
import { DISPATCH_ASPECTS } from "../src/hxoa/dispatch";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { StatusCache } from "../src/hxoa/mapping-status";
import { HxoaHub } from "../src/hxoa/plugin";
import { handleHxoaPush } from "../src/hxoa/push";
import { BASE as ORIGIN, OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { HXOA_ASPECTS, aspectHost } from "./hxoa-aspects";

// hxoa-dispatch 与原话绑定测试共用的夹具 (#612 P11): 群里 @ 派活 → 进度卡 → 随检查点更新 → PR 合入收卡; 假 hxoad (推送), 假网关, 假 GitHub webhook
export const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

export const env = { TOKEN_SECRET: "s3cret" } as never;
export const ADMIN = "hxadm_abcdefgh12345678";
export const HXOA = "https://h.example";
export const CLOUD = "https://cloud.example";
export const CLOUD_TOKEN = "cloud_token_1";
export const WS = "w:team";
export const G1 = "1001";
export const WS_ID = "a1b2";
export const BOT = "bot1";
export const ACCOUNT = "a1";
export const REPO = "HengXin666/HX-AIOA";
export const ISSUE_TITLE = "群里派活出进度卡";
export const goTime = (ms: number) => new Date(ms).toISOString().replace("Z", "123456Z");

export type Lane = { tok: string; ws: string; label: string; state: string; last: string; plan?: { steps: string[]; done: number; at: string }; attention?: { kind: string; at: string; text: string }[] };

/** 假 hxoad: 建连接令牌, state 列出令牌 (分支可改), activity 可设, 记下推送登记的密钥。 */
export function fakeHxoad() {
  const f = { toks: new Map<string, string>(), branch: new Map<string, string>(), lanes: [] as Lane[], push: null as null | { url: string; secret: string } };
  let n = 0;
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN}`) return Response.json({ ok: false }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.15.0", admin: "aioa", public_url: HXOA });
    if (k === "PUT /push") return (f.push = JSON.parse(String(init?.body))), Response.json({ ok: true });
    if (k === "GET /state") {
      const tokens = [...f.toks].map(([id, label]) => ({ id, label, online: true, last_seen: "", ops: 0, worker: { exists: true, branch: f.branch.get(id) ?? `hxoa/${label}-${id}` } }));
      return Response.json({ ok: true, server: "hxoad/2.15.0", public_url: HXOA, workspaces: [{ id: WS_ID, name: "HX-AIOA", path: "/x", workers: true, exec: true, git: true, online: 0, tokens }] });
    }
    if (k === "GET /activity") {
      const agents = f.lanes.map((l) => ({ id: `${l.tok}/main`, ws: l.ws, home: false, tok: l.tok, label: l.label, agent: "main", state: l.state, ...(l.plan ? { plan: l.plan } : {}), ops: 1, writes: 0, files: [], repos: [], started: l.last, last: l.last, recent: [], spark: [], ckpts: 0, fails: 0, attention: l.attention ?? [] }));
      return Response.json({ now: new Date().toISOString(), agents });
    }
    if (k === `POST /workspaces/${WS_ID}/tokens`) {
      const id = `c${(++n).toString(16)}`;
      f.toks.set(id, (JSON.parse(String(init?.body)) as { label: string }).label);
      return Response.json({ ok: true, token: { id, label: f.toks.get(id), secret: `hx_conn_${id}_0123456789` }, prompt: "" });
    }
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return { f, net: net as typeof fetch };
}

/** 假网关: 工作区里有一个叫 Muse 的 Agent; 发给它的落到对话 p0。 */
export function fakeGateway() {
  const g = { p0: [] as string[] };
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/api/v1", "");
    const method = init?.method ?? "GET";
    if (path === "/health") return Response.json({ ok: true, version: "1.0.0" });
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${CLOUD_TOKEN}`) return Response.json({ ok: false }, { status: 401 });
    if (method === "GET" && path === "/workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [{ id: BOT, name: "Muse", groupId: "" }, { id: "bot2", name: "别人" }], accounts: {} } });
    if (method === "POST" && path === `/bots/${BOT}/messages`) {
      g.p0.push((JSON.parse(String(init?.body)) as { text: string }).text);
      return Response.json({ ok: true, messageId: `m${g.p0.length}`, accountId: ACCOUNT, projectId: "p0" });
    }
    const m = /^\/accounts\/a1\/projects\/p0\/messages$/.exec(path);
    if (method === "POST" && m) {
      g.p0.push((JSON.parse(String(init?.body)) as { text: string }).text);
      return Response.json({ ok: true, messageId: `m${g.p0.length}` });
    }
    return Response.json({ ok: false, error: { message: "not found" } }, { status: 404 });
  };
  return { g, net: net as typeof fetch };
}

// GitHub 插件的 issue 读法 (切点 vcs.issue.read) 用假的: 只认得 #12 与 #21
export const FAKE_ISSUES: GrantAdvices<unknown> = {
  "vcs.issue.read": async (_svc, jp, next) => (jp.input.number === 12 || jp.input.number === 21 ? { title: ISSUE_TITLE, url: `https://github.com/${REPO}/issues/${jp.input.number}`, repo: REPO } : next()),
};

export const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

// 项目 j:a: u_pa 管理员 (建映射, 映射主人), u_in 成员 (接入云 Agent, 接了网关), u_x 普通成员; 群 G1 继承项目映射
export async function setup() {
  const t = chatCore(["u_pa", "u_in", "u_x"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const { f, net } = fakeHxoad();
  const hub = new HxoaHub(env, t.sql, OWNER_UID, net, { core: () => t.core } as never);
  const gw = fakeGateway();
  const cloud = new CloudAgentHub(env, t.sql, { gateway: "cg_gateway", sent: "cg_sent", delivery: "cg_delivery" }, gw.net, OWNER_UID);
  const host = aspectHost(() => t.core, [
    { id: HXOA_PLUGIN, svc: hub, aspects: { ...HXOA_ASPECTS, ...DISPATCH_ASPECTS, ...CARD_ASPECTS } },
    { id: CLOUD_AGENT_PLUGIN, svc: cloud, aspects: { ...SESSION_SEND_ASPECTS, ...SESSION_TARGET_ASPECTS } },
    { id: GITHUB_PLUGIN, svc: null, aspects: FAKE_ISSUES },
  ]);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}), tz: async () => "Asia/Shanghai" }, l2a: { ...host, on: () => true, publish: () => undefined } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  // 卡片不写死路由, 走规则引擎: 补上夹具里规则引擎要的设置与时区
  Object.assign((t.core.pipeline as unknown as { config: object }).config, { settings: async () => ({}), tz: async () => "Asia/Shanghai" });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in", "u_x"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.joinProject("j:a", "u_pa", "admin");
  for (const u of ["u_in", "u_x"]) t.projects.joinProject("j:a", u, "member");
  t.projects.place(G1, "j:a", 0);
  t.chats.patchChat(G1, { title: "后端" });
  const conn = (await hub.of("u_pa").add({ name: "本机", base: HXOA, token: ADMIN })).id;
  await cloud.of("u_in").add({ name: "我的网关", base: CLOUD, token: CLOUD_TOKEN });
  const req = (uid: string, routes: typeof MAPPING_ROUTES, method: string, path: string, body?: unknown) =>
    call(t.core, routes, memberWho(uid), method, `/api/v1${path}`, body).catch((e: unknown) => {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    });
  assert.equal((await req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { conn, ws: WS_ID })).status, 200);
  Object.assign(hub, { status: new StatusCache(0) });
  const m = hub.mappings.get({ kind: "project", id: "j:a" }) as Mapping;
  const issue = async (body: Record<string, unknown>) => {
    const r = await req("u_in", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], workspace: true, ...body });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (r.body as unknown as CtxGrantIssued).grant;
  };
  /** 有人在群里说话 (可 @ 外接令牌), 等派活切点跑完。 */
  const say = async (uid: string, text: string, mentions: string[] = []) => {
    const ev = await t.core.pipeline.fromInput({ kind: "event", channel: G1, ...(mentions.length ? { mentions } : {}), data: { title: text, severity: "normal" } }, { source: { id: `user:${uid}`, name: uid, type: "user" }, by: uid }, { action: "push", channels: ["ws"] });
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    return ev;
  };
  /** hxoad 推一次心跳 (按登记的密钥签名)。 */
  const beat = async (at: number, lanes: unknown[]) => {
    const raw = JSON.stringify({ type: "heartbeat", at: goTime(at), server: "hxoad/2.15.0", public_url: HXOA, workspaces: [{ id: WS_ID, name: "HX-AIOA", tokens: 2, online_tokens: [] }], activity: { lanes } });
    const sig = "sha256=" + createHmac("sha256", f.push!.secret).update(raw).digest("hex");
    const r = await handleHxoaPush(t.core as Core, new Request(`${ORIGIN}/api/v1/hxoa/${conn}/push`, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": sig, "X-Hxoa-Event": "heartbeat" } }), conn, at);
    assert.equal(r.status, 200);
  };
  const lane = (tok: string, at: number, step: string, ckpt: string, state = "working") => ({ tok, label: "x", agent: "main", ws: WS_ID, state, last: goTime(at), step, ckpt });
  /** 群里这张卡现在的样子 (同一个消息 id 的最新版本)。 */
  const cardMsg = (grant: string, cardId: string) => t.store.byDedupe(`${ctxSourceId(grant)}|${PROGRESS_DEDUPE_PREFIX}${cardId}`) as EventEnvelope | null;
  const pr = (action: string, merged: boolean, body: string, at: number) =>
    emitPr(t.core, "pull_request", { action, repository: { full_name: REPO }, pull_request: { number: 40, html_url: `https://github.com/${REPO}/pull/40`, title: "feat: 进度卡", body, merged, head: { ref: "hxoa/muse-12-card" } } }, ["u_pa"], at);
  return { ...t, hub, f, gw: gw.g, conn, m, req, issue, say, beat, lane, cardMsg, pr };
}

export const groupMsgs = (store: { since: (s: number, n: number) => Envelope[] }) => store.since(0, 100).filter((e) => e.channel === G1);
