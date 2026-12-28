import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import {
  CLOUD_AGENT_PLUGIN,
  GITHUB_PLUGIN,
  HXOA_PLUGIN,
  PROGRESS_DEDUPE_PREFIX,
  cardStep,
  closesIssues,
  ctxMention,
  ctxSourceId,
  issueOfBranch,
  parseDispatch,
  progressStepText,
  type CtxChatBots,
  type CtxGrantIssued,
  type Envelope,
  type EventEnvelope,
  type Mapping,
  type ProgressCard,
  type Project,
} from "@hx-aioa/protocol";
import { CloudAgentHub } from "../src/cloud-agent/plugin";
import { SESSION_SEND_ASPECTS } from "../src/cloud-agent/session-send";
import { SESSION_TARGET_ASPECTS } from "../src/cloud-agent/session-target";
import type { Core } from "../src/core";
import type { GrantAdvices } from "../src/ctx/grant-points";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CTX_MENTION_ROUTES } from "../src/ctx/mention";
import { CtxService } from "../src/ctx/service";
import { emitDeploy, emitPr } from "../src/github/vcs-points";
import { ApiFail } from "../src/http";
import { CARD_ASPECTS } from "../src/hxoa/cards";
import { DISPATCH_ASPECTS } from "../src/hxoa/dispatch";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { StatusCache, readMapped } from "../src/hxoa/mapping-status";
import { HxoaHub } from "../src/hxoa/plugin";
import { handleHxoaPush } from "../src/hxoa/push";
import { BASE as ORIGIN, OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { HXOA_ASPECTS, aspectHost } from "./hxoa-aspects";
import { meterWrites } from "./write-meter";

// #612 P11: 群里 @ 派活 → 进度卡 → 随检查点更新 → PR 合入收卡; 假 hxoad (推送), 假网关, 假 GitHub webhook
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const HXOA = "https://h.example";
const CLOUD = "https://cloud.example";
const CLOUD_TOKEN = "cloud_token_1";
const WS = "w:team";
const G1 = "1001";
const WS_ID = "a1b2";
const BOT = "bot1";
const ACCOUNT = "a1";
const REPO = "HengXin666/HX-AIOA";
const ISSUE_TITLE = "群里派活出进度卡";
const goTime = (ms: number) => new Date(ms).toISOString().replace("Z", "123456Z");

type Lane = { tok: string; ws: string; label: string; state: string; last: string; plan?: { steps: string[]; done: number; at: string }; attention?: { kind: string; at: string; text: string }[] };

/** 假 hxoad: 建连接令牌, state 列出令牌 (分支可改), activity 可设, 记下推送登记的密钥。 */
function fakeHxoad() {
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
function fakeGateway() {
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
const FAKE_ISSUES: GrantAdvices<unknown> = {
  "vcs.issue.read": async (_svc, jp, next) => (jp.input.number === 12 || jp.input.number === 21 ? { title: ISSUE_TITLE, url: `https://github.com/${REPO}/issues/${jp.input.number}`, repo: REPO } : next()),
};

const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

// 项目 j:a: u_pa 管理员 (建映射, 映射主人), u_in 成员 (接入云 Agent, 接了网关), u_x 普通成员; 群 G1 继承项目映射
async function setup() {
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
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: { ...host, on: () => true, publish: () => undefined } });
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

const groupMsgs = (store: { since: (s: number, n: number) => Envelope[] }) => store.since(0, 100).filter((e) => e.channel === G1);

test("协议: 派活指令, 分支里的 issue 号, Closes, 第 n/m 步, cardStep 状态流转", () => {
  assert.deepEqual(parseDispatch("@Muse 做 #12 先看卡件"), { issue: 12, mode: "continue" });
  assert.deepEqual(parseDispatch("新任务: 做 #7"), { issue: 7, mode: "reset" });
  assert.equal(parseDispatch("看看 #12 怎么做"), null);
  assert.equal(issueOfBranch("hxoa/oa_2-612-p11"), 612);
  assert.equal(issueOfBranch("hxoa/oa_1-2f21a422"), null, "hxoa 自己的令牌分支不算");
  assert.equal(issueOfBranch("hxoa/oa_1-12345678"), null, "8 位纯数字的令牌 id 也不算");
  assert.deepEqual(closesIssues("Closes #636\nRefs #612\nfixes #7, Resolves: #8"), [636, 7, 8]);
  assert.equal(progressStepText({ done: 1, total: 3, title: "写渲染器" }), "第 2/3 步 · 写渲染器");
  assert.equal(progressStepText({ done: 3, total: 3 }), "第 3/3 步");
  const c0: ProgressCard = { issue: 12, agent: "Muse", state: "queued", origin: "group", at: 0 };
  const c1 = cardStep(c0, { kind: "agent", at: 1, step: { done: 0, total: 3 } });
  assert.equal(c1.state, "working");
  const c2 = cardStep(c1, { kind: "agent", at: 2, ckpt: { phase: "block", text: "等你定配色", at: 2 } });
  assert.deepEqual([c2.state, c2.blocker], ["blocked", "等你定配色"]);
  const c3 = cardStep(c2, { kind: "agent", at: 3, step: { done: 1, total: 3 } });
  assert.deepEqual([c3.state, c3.blocker], ["working", undefined], "下一步一动卡点就解了");
  const done = cardStep(c3, { kind: "pr", at: 4, action: "merged", pr: { number: 40, url: "u" } });
  assert.equal(done.state, "done");
  assert.equal(cardStep(done, { kind: "agent", at: 5, step: { done: 2, total: 3 } }), done, "收了的卡不再变");
});

test("闭环: 群里 @ 做 #12 → 派到网关并出卡 → 心跳推进 (节流) → 轮询补步骤标题 → 卡点 → PR 打开填链接 → 合入收卡", async () => {
  const t = await setup();
  const g = await t.issue({ product: "muse", name: "Muse" });
  const link = t.hub.mappings.linkByGrant(g.id)!;
  await t.say("u_in", "@Muse 做 #12 先看能不能复用卡件", [ctxMention(g.id)]);

  // 派活: 第一次经 agent.session.target 找到网关上同名的 Agent, 初始化提示与活拼成一条
  assert.equal(t.gw.p0.length, 1);
  assert.match(t.gw.p0[0]!, /以后我要你做的事都发在这个对话里/);
  assert.match(t.gw.p0[0]!, /新活: #12 群里派活出进度卡/);
  assert.match(t.gw.p0[0]!, /Closes #12/);
  const row = t.hub.cards.openOf(link.conn, link.tok)[0]!;
  assert.deepEqual([row.issue, row.channel, row.u, row.card.state, row.card.title, row.card.origin], [12, G1, "u_pa", "queued", ISSUE_TITLE, "group"]);
  const first = t.cardMsg(g.id, row.id)!;
  assert.equal(first.source.id, ctxSourceId(g.id), "卡片由这个 Agent 发");
  assert.equal(first.data.progress?.issue, 12);
  assert.notEqual(first.route?.action, "silent", "新卡照群消息提醒");

  // 心跳: 第 1/3 步; 10 秒后又一步被节流, 30 秒后补发; 同一个消息 id
  const T = Date.now();
  await t.beat(T + 1000, [t.lane(link.tok, T + 1000, "1/3", "plan: 三步")]);
  const m1 = t.cardMsg(g.id, row.id)!;
  assert.deepEqual([m1.id, m1.data.progress?.state, m1.data.progress?.step?.done], [first.id, "working", 1]);
  assert.ok(!["push", "alert"].includes(m1.route?.action ?? ""), "换内容不响铃 (规则引擎: 同一事件更新)");
  await t.beat(T + 10_000, [t.lane(link.tok, T + 10_000, "2/3", "impl: 协议写好")]);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.step?.done, 1, "不到 30 秒不重发");
  assert.equal(t.hub.cards.get(row.id)!.dirty, true);
  await t.beat(T + 45_000, [t.lane(link.tok, T + 45_000, "2/3", "impl: 协议写好")]);
  const m2 = t.cardMsg(g.id, row.id)!.data.progress!;
  assert.deepEqual([m2.step?.done, m2.ckpt?.text], [2, "协议写好"]);

  // 轮询群工作区: activity 给出计划步骤标题
  t.f.lanes = [{ tok: link.tok, ws: WS_ID, label: "Muse", state: "working", last: new Date(T + 80_000).toISOString(), plan: { steps: ["协议", "服务端", "两端渲染"], done: 2, at: new Date(T).toISOString() } }];
  await readMapped(t.hub, t.m, ORIGIN, T + 90_000);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.step?.title, "两端渲染");

  // 卡点: 状态变了立刻发, 不等节流
  await t.beat(T + 95_000, [t.lane(link.tok, T + 95_000, "2/3", "block: 等你定配色")]);
  const m3 = t.cardMsg(g.id, row.id)!.data.progress!;
  assert.deepEqual([m3.state, m3.blocker], ["blocked", "等你定配色"]);
  // 群在读名单 (GET /chats/{channel}/ctx) 带它在本群最新一张开着的卡 (切点 agent.work.card, #779)
  t.core.ctx.store.join(t.core.ctx.store.grant(g.id)!);
  const bots = async () => ((await t.req("u_x", CTX_MENTION_ROUTES, "GET", `/chats/${G1}/ctx`)).body as unknown as CtxChatBots).bots;
  const live = (await bots()).find((b) => b.id === ctxMention(g.id))!;
  assert.deepEqual([live.card?.issue, live.card?.state, live.card?.blocker], [12, "blocked", "等你定配色"]);

  // PR: 正文 Closes #12 的打开时填链接, 合入时收卡; 别的 PR 不碰
  await t.pr("opened", false, "Refs #99", T + 100_000);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.pr, undefined);
  await t.pr("opened", false, "Closes #12\nRefs #612", T + 101_000);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.pr?.url, `https://github.com/${REPO}/pull/40`);
  await t.pr("closed", true, "Closes #12\nRefs #612", T + 102_000);
  const end = t.cardMsg(g.id, row.id)!;
  assert.deepEqual([end.id, end.data.progress?.state], [first.id, "done"]);
  assert.equal((await bots()).find((b) => b.id === ctxMention(g.id))?.card, undefined, "合入收卡后右栏与胶囊不再有这张 (#779)");
  assert.equal(t.hub.cards.get(row.id)!.done, true);
  await t.beat(T + 200_000, [t.lane(link.tok, T + 200_000, "3/3", "ship: 收尾")]);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.state, "done", "收了的卡心跳不再动");

  // 第二次派活复用同一个对话, 不再带初始化提示
  await t.say("u_pa", "@Muse 做 #13", [ctxMention(g.id)]);
  assert.equal(t.gw.p0.length, 2);
  assert.doesNotMatch(t.gw.p0[1]!, /以后我要你做的事都发在这个对话里/);
  assert.equal(t.hub.cards.openOf(link.conn, link.tok)[0]!.issue, 13, "映射主人也能派");
});

test("权限: 不是颁发人也不是映射主人, 派不出去, Agent 在群里回一句; 不是派活指令照普通 @", async () => {
  const t = await setup();
  const g = await t.issue({ product: "muse", name: "Muse" });
  const link = t.hub.mappings.linkByGrant(g.id)!;
  const asked = await t.say("u_x", "@Muse 做 #12", [ctxMention(g.id)]);
  assert.equal(t.gw.p0.length, 0, "没发到网关");
  assert.equal(t.hub.cards.openOf(link.conn, link.tok).length, 0, "没出卡");
  const reply = groupMsgs(t.store).find((e) => e.source.id === ctxSourceId(g.id)) as EventEnvelope;
  assert.match(reply.data.summary ?? reply.data.title, /只有接入 Muse 的人或本群工作区映射的主人能给它派活/);
  assert.equal(reply.reply?.seq, asked.seq, "引用那句 @");
  await t.say("u_x", "@Muse 看看这个", [ctxMention(g.id)]);
  assert.equal(t.gw.p0.length, 0);
  assert.equal(groupMsgs(t.store).filter((e) => e.source.id === ctxSourceId(g.id)).length, 1, "普通 @ 不回拒绝");
});

// #926 第三片: 接入时开了工作区, 派活到进不了工作区的地方: 点名哪项, 为什么, 怎么办, 话照普通 @ 转; 没开工作区的不提示
test("派活进不了工作区: 没映射 / 接入时跳过各点名一句并照普通 @; 没开工作区的不提示", async () => {
  const t = await setup();
  const g = await t.issue({ product: "muse", name: "Muse" });
  const replies = () => groupMsgs(t.store).filter((e) => e.source.id === ctxSourceId(g.id)) as EventEnvelope[];
  const text = (e: EventEnvelope) => e.data.summary ?? e.data.title;
  // 它那项接入时没接上 (关联没了, 授权仍是开了工作区的)
  t.hub.mappings.unlink(g.id);
  const asked = await t.say("u_in", "@Muse 做 #12", [ctxMention(g.id)]);
  assert.equal(t.gw.p0.length, 0, "没当派活发到网关");
  const r1 = replies()[0]!;
  assert.equal(text(r1), "工作区派活没接上, 已照普通 @ 转给它: 项目「j:a」 已跳过 (它接入时这个工作区没接上); 怎么办: 修好映射 (如 hxoad 在线) 后重新接入并勾同时接入工作区");
  assert.equal(r1.reply?.seq, asked.seq, "引用那句 @");
  // 本群所在项目的映射删了
  assert.ok(t.hub.mappings.clear({ kind: "project", id: "j:a" }));
  await t.say("u_in", "@Muse 做 #21", [ctxMention(g.id)]);
  assert.match(text(replies()[1]!), /项目「j:a」 已跳过 \(没有工作区映射\); 怎么办: 在项目, 域或群的设置里建一条工作区映射/);
  // 没开工作区接入的: 照普通 @, 不回
  const plain = await t.issue({ product: "muse", name: "Muse 2", workspace: false });
  await t.say("u_in", "@Muse 2 做 #12", [ctxMention(plain.id)]);
  assert.equal(groupMsgs(t.store).filter((e) => e.source.id === ctxSourceId(plain.id)).length, 0);
});

test("Hark 对话里派的活: 按分支名 hxoa/<身份>-<N>-... 在它接入的群出卡, 之后同样更新, PR 合入收卡", async () => {
  const t = await setup();
  const g = await t.issue({ product: "hark", name: "Hark", perms: ["read"] });
  const link = t.hub.mappings.linkByGrant(g.id)!;
  t.f.branch.set(link.tok, "hxoa/hark-21-login");
  const T = Date.now();
  t.f.lanes = [{ tok: link.tok, ws: WS_ID, label: "Hark", state: "working", last: new Date(T).toISOString(), plan: { steps: ["看代码", "改"], done: 0, at: new Date(T).toISOString() } }];
  await readMapped(t.hub, t.m, ORIGIN, T + 1000);
  const row = t.hub.cards.openOf(link.conn, link.tok)[0]!;
  assert.deepEqual([row.issue, row.channel, row.card.origin, row.card.title, row.card.step?.title], [21, G1, "hark", ISSUE_TITLE, "看代码"]);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.agent, "Hark");
  await readMapped(t.hub, t.m, ORIGIN, T + 2000);
  assert.equal(t.hub.cards.openOf(link.conn, link.tok).length, 1, "同一个 issue 只出一张");
  await t.pr("closed", true, "Closes #21", T + 3000);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.state, "done");
  // Hark 在群里被 @ 做 #N: 不接, 回一句, 不出卡
  await t.say("u_in", "@Hark 做 #12", [ctxMention(g.id)]);
  assert.equal(t.hub.cards.find(G1, 12, g.id), null, "群里 @ Hark 不出卡");
  const said = groupMsgs(t.store).filter((e) => e.source.id === ctxSourceId(g.id)).at(-1) as EventEnvelope;
  assert.match(said.data.summary ?? said.data.title, /Hark 只在主人的 Hark 对话里接活/);
});

test("没有进度卡的 Agent: 群在读名单带它在 hxoa 里此刻的进度 (第几步, 步骤标题, 检查点, 认得出的 issue), 不出卡不发消息; 不干活或离线就没有 (#807)", async () => {
  const t = await setup();
  const g = await t.issue({ product: "muse", name: "Muse" });
  const link = t.hub.mappings.linkByGrant(g.id)!;
  t.core.ctx.store.join(t.core.ctx.store.grant(g.id)!);
  const bot = async () => ((await t.req("u_x", CTX_MENTION_ROUTES, "GET", `/chats/${G1}/ctx`)).body as unknown as CtxChatBots).bots.find((b) => b.id === ctxMention(g.id))!;
  assert.equal((await bot()).progress, undefined, "没心跳就没有");
  const T = Date.now();
  const before = groupMsgs(t.store).length;
  await t.beat(T, [t.lane(link.tok, T, "1/3", "impl: 改 #31 的协议")]);
  const p = (await bot()).progress!;
  assert.deepEqual([p.state, p.step, p.ckpt?.phase, p.ckpt?.text, p.issue, (await bot()).card], ["working", { done: 1, total: 3 }, "impl", "改 #31 的协议", 31, undefined]);
  assert.equal(t.hub.cards.openOf(link.conn, link.tok).length, 0, "不出卡");
  assert.equal(groupMsgs(t.store).length, before, "不往群里发消息");
  // 轮询读到 activity 的计划: 同一步带上标题, 并记住给之后的心跳
  t.f.lanes = [{ tok: link.tok, ws: WS_ID, label: "Muse", state: "working", last: new Date(T + 1000).toISOString(), plan: { steps: ["协议", "服务端", "两端"], done: 1, at: new Date(T).toISOString() } }];
  await readMapped(t.hub, t.m, ORIGIN, T + 2000);
  await t.beat(T + 3000, [t.lane(link.tok, T + 3000, "1/3", "impl: 接口写好")]);
  assert.deepEqual((await bot()).progress?.step, { done: 1, total: 3, title: "服务端", items: ["协议", "服务端", "两端"] });
  await t.beat(T + 4000, [t.lane(link.tok, T + 4000, "2/3", "block: 等你定配色")]);
  const b = (await bot()).progress!;
  assert.deepEqual([b.state, b.blocker, b.step?.title], ["blocked", "等你定配色", undefined], "换步后旧标题不再用, block 阶段算卡住");
  await t.beat(T + 5000, [t.lane(link.tok, T + 5000, "2/3", "impl: x", "idle")]);
  assert.equal((await bot()).progress, undefined, "不在干活就没有");
});

// #1424 (#1423 Q2): 进度卡中间版不落库, 和回合卡一样; 状态变, PR 事件, 收卡才落 ev 与 p_hengxin666_hxoa_card
test("进度卡同状态的进度只发实时帧: 20 次 ev 与 p_hengxin666_hxoa_card 写 0 行, 状态变 1 次落库, 开 PR 落库; 内存丢了显示落库版, 下一次心跳补齐", async () => {
  const t = await setup();
  const g = await t.issue({ product: "muse", name: "Muse" });
  const link = t.hub.mappings.linkByGrant(g.id)!;
  await t.say("u_in", "@Muse 做 #12", [ctxMention(g.id)]);
  const row = t.hub.cards.openOf(link.conn, link.tok)[0]!;
  const id = t.cardMsg(g.id, row.id)!.id;
  const T = Date.now();
  await t.beat(T + 1000, [t.lane(link.tok, T + 1000, "1/30", "plan: 开工")]);
  const working = t.cardMsg(g.id, row.id)!;
  assert.equal(working.data.progress?.state, "working");
  const frames: Envelope[] = [];
  const sockets = t.core.pipeline["sockets"] as { deliverEv: (e: Envelope) => void };
  const deliver = sockets.deliverEv.bind(sockets);
  sockets.deliverEv = (e: Envelope) => (frames.push(e), deliver(e));
  const w = meterWrites(t.sql);

  // 同一状态 20 次进度变化 (每次隔 45 秒, 都过了节流, 每次都发卡), 中间夹节流期内的一次
  for (let i = 2; i <= 21; i++) {
    const at = T + i * 45_000;
    await t.beat(at, [t.lane(link.tok, at, `${i}/30`, `impl: 第 ${i} 步`)]);
    if (i === 10) await t.beat(at + 5000, [t.lane(link.tok, at + 5000, `${i}/30`, "impl: 节流期内")]);
  }
  assert.equal(w.by.ev ?? 0, 0, "ev 写 0 行");
  assert.equal(w.by.p_hengxin666_hxoa_card ?? 0, 0, "p_hengxin666_hxoa_card 写 0 行 (dirty 只在内存)");
  const mine = frames.filter((f) => f.id === id);
  assert.equal(mine.length, 20, "每次发卡都有实时帧, 实时性不降");
  assert.ok(mine.every((f) => f.seq === working.seq), "帧带库里那版的 seq, 客户端按 id 原地替换");
  const now = t.cardMsg(g.id, row.id)!;
  assert.deepEqual([now.seq, now.data.progress?.step?.done, now.data.progress?.ckpt?.text], [working.seq, 21, "第 21 步"], "读 (按去重键) 盖上内存最新版");
  assert.equal(t.hub.cards.get(row.id)!.card.step?.done, 21, "卡片表读也盖上内存最新版");
  const raw = (sql: SqlStorage, q: string, ...b: unknown[]) => JSON.parse(sql.exec<{ body: string }>(q, ...b).toArray()[0]!.body);
  assert.equal(raw(t.sql, "SELECT body FROM ev WHERE id = ?", id).data.progress.step.done, 1, "库里还是上一次状态变化那版");

  // 状态变化 1 次: ev 删 1 插 1 (连 5 个索引与序号表约 11 行, ≤12), p_hengxin666_hxoa_card 改 1 行
  w.reset();
  const T2 = T + 22 * 45_000;
  await t.beat(T2, [t.lane(link.tok, T2, "21/30", "block: 等你定配色")]);
  assert.deepEqual(w.by, { ev: 2, p_hengxin666_hxoa_card: 1 }, "状态变化落库: ev 表 2 行, 卡片表 1 行");
  const blocked = t.cardMsg(g.id, row.id)!;
  assert.equal(blocked.data.progress?.state, "blocked");
  assert.ok(blocked.seq > working.seq, "状态变化换新 seq, 群里历史只留状态变化的版本");

  // PR 打开 (状态不变) 也落库
  w.reset();
  await t.pr("opened", false, "Closes #12", T2 + 1000);
  assert.equal(w.by.ev, 2, "开 PR 填链接落库");
  const withPr = t.cardMsg(g.id, row.id)!;
  assert.equal(withPr.data.progress?.pr?.number, 40);

  // DO 回收 (新实例): 内存覆盖丢了, 读到落库版; 下一次心跳补齐, 仍不写库
  const T3 = T2 + 60_000;
  await t.beat(T3, [t.lane(link.tok, T3, "22/30", "block: 还在等配色")]);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.step?.done, 22);
  (t.store as unknown as { held: Map<string, Envelope> }).held.clear();
  (t.hub.cards as unknown as { mem: Map<string, unknown> }).mem.clear();
  const rebuilt = t.cardMsg(g.id, row.id)!;
  assert.deepEqual([rebuilt.seq, rebuilt.data.progress?.step?.done, rebuilt.data.progress?.pr?.number], [withPr.seq, 21, 40], "回收后显示最近落库版");
  w.reset();
  const T4 = T3 + 60_000;
  await t.beat(T4, [t.lane(link.tok, T4, "23/30", "block: 配色定了吗")]);
  const healed = t.cardMsg(g.id, row.id)!;
  assert.deepEqual([healed.seq, healed.data.progress?.step?.done, healed.data.progress?.state], [withPr.seq, 23, "blocked"], "下一次心跳补齐");
  assert.equal(w.total(), 0, "补齐也不写库");

  // 合入收卡落库
  w.reset();
  await t.pr("closed", true, "Closes #12", T4 + 1000);
  assert.equal(t.cardMsg(g.id, row.id)!.data.progress?.state, "done");
  assert.equal(w.by.ev, 2);
  assert.equal(t.hub.cards.get(row.id)!.done, true);
});

test("原话绑定 (#2169 第 2, 4 步): 派活 #12 → 心跳里分支 -i21 回填 issue → PR 合入 → 部署钩子 deployed → 部署后的 verify 检查点 verified; 部署前的 verify 不算", async () => {
  const t = await setup();
  const g = await t.issue({ product: "muse", name: "Muse" });
  const link = t.hub.mappings.linkByGrant(g.id)!;
  const said = await t.say("u_in", "@Muse 做 #12 拆子单实装", [ctxMention(g.id)]);
  const binds = t.core.chats.bindings;
  const now = () => binds.get(G1, said.seq)!;
  assert.deepEqual([now().issues, now().agents, now().stage], [[12], ["Muse"], "dispatched"]);

  // hxoa start 开了子单 #21: worker 分支末尾 -i21, 心跳到时回填进原话, 卡离开排队推进到 started
  t.f.branch.set(link.tok, "hxoa/muse-ab12cd34-i21");
  const T = Date.now();
  await readMapped(t.hub, t.m, ORIGIN, T);
  await t.beat(T + 1000, [t.lane(link.tok, T + 1000, "1/3", "impl: 开子单 #21")]);
  assert.deepEqual([now().issues, now().stage], [[12, 21], "started"]);
  assert.deepEqual(binds.keysOf(21).map((k) => ({ ...k })), [{ room: G1, seq: said.seq }]);

  // 合入前跑的测试不是线上实测
  await t.beat(T + 2000, [t.lane(link.tok, T + 2000, "2/3", "verify: 单测 31 过")]);
  assert.equal(now().stage, "started");
  assert.equal(now().evidence.some((e) => e.kind === "verify"), false);

  // PR 正文只写 Closes #21 (子单), 也连回派 #12 的那句原话
  await t.pr("opened", false, "Closes #21", T + 3000);
  await t.pr("closed", true, "Closes #21", T + 4000);
  assert.deepEqual([now().prs, now().stage], [[40], "merged"]);

  // 部署钩子: 默认分支上的部署工作流成功, 提交标题末尾 (#40); 别的工作流, 失败, 别的分支不算
  const run = (over: Record<string, unknown>, title = "feat: 进度卡 (#40)") => ({ action: "completed", repository: { full_name: REPO, default_branch: "main" }, workflow_run: { name: "服务端部署", path: ".github/workflows/deploy.yml", head_branch: "main", conclusion: "success", html_url: "https://github.com/o/r/actions/runs/9", head_commit: { message: `${title}\n\n* 正文` }, ...over } });
  emitDeploy(t.core, "workflow_run", run({ name: "server-test", path: ".github/workflows/server-test.yml" }), T + 5000);
  emitDeploy(t.core, "workflow_run", run({ conclusion: "failure" }), T + 5000);
  emitDeploy(t.core, "workflow_run", run({ head_branch: "hxoa/x" }), T + 5000);
  emitDeploy(t.core, "workflow_run", run({}, "feat: 别的 (#41)"), T + 5000);
  assert.equal(now().stage, "merged");
  emitDeploy(t.core, "workflow_run", run({}), T + 6000);
  assert.equal(now().stage, "deployed");
  assert.deepEqual(now().evidence.filter((e) => e.kind === "deploy").map((e) => e.ref), ["https://github.com/o/r/actions/runs/9"]);

  // 卡已收, 部署后的 verify 检查点按分支 -i21 找到原话; 同一条心跳重放不重复记
  await t.beat(T + 7000, [t.lane(link.tok, T + 7000, "3/3", "verify: 线上派一句新活, 落实 tab 看到绑定")]);
  await t.beat(T + 8000, [t.lane(link.tok, T + 7000, "3/3", "verify: 线上派一句新活, 落实 tab 看到绑定")]);
  assert.equal(now().stage, "verified");
  assert.deepEqual(now().evidence.filter((e) => e.kind === "verify").map((e) => e.ref), ["线上派一句新活, 落实 tab 看到绑定"]);
});
