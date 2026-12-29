import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_CHAT_NOTE, CTX_SETTING_ISSUER_PREFIX, PATH_SETTINGS, agentChatNote, ctxBotName, ctxMention, ctxMentionAllows, type CtxChatBot, type CtxMention, type CtxPollAgent, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CONFIG_ROUTES } from "../src/api-config";
import { allowed, type Principal } from "../src/core";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { botsView } from "../src/ctx/mention";
import { CtxService } from "../src/ctx/service";
import { BASE, OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";

const WS = "w:team";
const G1 = "1001";
const G3 = "1003";
const ISSUER = "u_in";
const PEER = "u_two";
const OTHER = "u_three";
const OUTSIDER = "u_out";
const BOT = "Codex";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

// 工作区 team: u_in, u_two, u_three 是成员; j:a 工作区可见 (G1), j:b 邀请制 (G3); u_out 不在工作区
function setup() {
  const t = chatCore([ISSUER, PEER, OTHER, OUTSIDER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const settings: Record<string, unknown> = {};
  Object.assign(t.core, { ctx, config: { settings: async () => settings } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER, OTHER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G3, "j:b", 0);
  const at = (id: string, from: string, extra: Partial<Envelope> = {}) =>
    t.core.pipeline.fromInput({ kind: "event", channel: G1, mentions: [ctxMention(id)], data: { title: "@Codex", severity: "normal" } } as never, { source: { id: `user:${from}`, name: from, type: "user" }, by: from, ...extra } as never, ROUTE_ROOM);
  const bot = (id: string) =>
    t.core.pipeline.fromInput({ kind: "event", channel: G1, mentions: [ctxMention(id)], data: { title: "@Codex", severity: "normal" } } as never, { source: { id: "agent:k1", name: "别人的 Agent", type: "agent" } }, ROUTE_ROOM);
  const ctxReq = async (token: string, method: string, path: string, body?: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, body: (text && (res.headers.get("Content-Type") ?? "").includes("json") ? JSON.parse(text) : null) as Record<string, any> };
  };
  const grant = async (scope: CtxScope = { kind: "project", id: "j:a" }, mention?: CtxMention) => {
    const r = await ctx.store.issue(ISSUER, { kind: "local", name: BOT, scope, perms: ["read", "listen", "send"], ttlMs: 90 * 86_400_000, ...(mention ? { mention } : {}) });
    // 每次从 cursor 开始看有没有触发
    const fired = async (cursor: number) => (await ctxReq(r.token, "GET", `/listen?cursor=${cursor}&wait=0&format=json`)).body?.trigger !== undefined;
    return { ...r, fired, send: (b: unknown) => ctxReq(r.token, "POST", "/send", b) };
  };
  const api = (who: Principal, method: string, path: string, body?: unknown) => call(t.core, CTX_GRANT_ROUTES, who, method, path, body).catch((e) => ({ status: e.status as number, body: {} as Record<string, unknown> }));
  const bots = async (who: Principal, ch = G1) => {
    const r = await api(who, "GET", `/api/v1/chats/${ch}/ctx`);
    return { status: r.status, bots: (r.body.bots ?? []) as CtxChatBot[], polls: r.body.polls as CtxPollAgent[] | undefined };
  };
  return { ...t, ctx, settings, at, bot, grant, api, bots };
}

test("谁能 @: 默认只有颁发者, all 放行看得到本群的人与 Agent, list 只放行名单与颁发者", async () => {
  const t = setup();
  const self = await t.grant();
  let head = t.store.head();
  await t.at(self.grant.id, PEER);
  await t.bot(self.grant.id);
  assert.equal(await self.fired(head), false);
  await t.at(self.grant.id, ISSUER);
  assert.equal(await self.fired(head), true);

  const all = await t.grant(undefined, { mode: "all" });
  head = t.store.head();
  await t.at(all.grant.id, PEER);
  assert.equal(await all.fired(head), true);
  head = t.store.head();
  await t.bot(all.grant.id);
  assert.equal(await all.fired(head), true);

  t.ctx.store.revoke(ISSUER, self.grant.id);
  t.ctx.store.revoke(ISSUER, all.grant.id);
  const list = await t.grant(undefined, { mode: "list", users: [PEER] });
  head = t.store.head();
  await t.at(list.grant.id, OTHER);
  await t.bot(list.grant.id);
  assert.equal(await list.fired(head), false);
  await t.at(list.grant.id, PEER);
  assert.equal(await list.fired(head), true);
  head = t.store.head();
  await t.at(list.grant.id, ISSUER);
  assert.equal(await list.fired(head), true);
});

test("颁发与修改 mention: 格式与账号校验, 只有颁发者能改, 改完立刻生效", async () => {
  const t = setup();
  const issue = (mention: unknown) => t.api(memberWho(ISSUER), "POST", "/api/v1/ctx-grants", { kind: "local", name: "A", scope: { kind: "project", id: "j:a" }, perms: ["listen"], mention });
  assert.equal((await issue({ mode: "everyone" })).status, 400);
  assert.equal((await issue({ mode: "list", users: [] })).status, 400);
  assert.equal((await issue({ mode: "list", users: ["u_nobody"] })).status, 400);
  const ok = await issue({ mode: "list", users: [PEER, PEER] });
  assert.equal(ok.status, 200);
  const id = (ok.body.grant as { id: string; mention: CtxMention }).id;
  assert.deepEqual((ok.body.grant as { mention: CtxMention }).mention, { mode: "list", users: [PEER] });
  assert.equal((await t.api(memberWho(PEER), "PATCH", `/api/v1/ctx-grants/${id}`, { mention: { mode: "all" } })).status, 404);
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", `/api/v1/ctx-grants/${id}`, { mention: { mode: "x" } })).status, 400);
  const p = await t.api(memberWho(ISSUER), "PATCH", `/api/v1/ctx-grants/${id}`, { mention: { mode: "self" } });
  assert.equal(p.status, 200);
  assert.deepEqual(t.ctx.store.grant(id)!.mention, { mode: "self" });
});

test("本群在读: 看得到本群的人都能看, 带颁发者与 canMention, 不含范围外, 关外接, 过期的; 读不到的 403", async () => {
  const t = setup();
  const g = await t.grant();
  await t.grant({ kind: "room", channel: G3 });
  const pending = await t.bots(memberWho(ISSUER));
  assert.deepEqual(pending.bots, [{ id: ctxMention(g.grant.id), name: BOT, label: BOT, kind: "local", mode: "readwrite", face: {}, issuer: { id: ISSUER, name: ISSUER }, canMention: false, canEdit: true, joined: false }], "没接入的只给颁发人, 不能 @ (#661)");
  assert.deepEqual((await t.bots(memberWho(PEER))).bots, [], "别人看不到没接入的");
  t.ctx.store.join(t.ctx.store.grant(g.grant.id)!);
  const mine = await t.bots(memberWho(ISSUER));
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.bots, [{ id: ctxMention(g.grant.id), name: BOT, label: BOT, kind: "local", mode: "readwrite", face: {}, issuer: { id: ISSUER, name: ISSUER }, canMention: true, canEdit: true, joined: true }]);
  assert.equal((await t.bots(memberWho(PEER))).bots[0]!.canEdit, undefined, "只有创建者能改名字与头像 (#757)");
  const peer = await t.bots(memberWho(PEER));
  assert.equal(peer.bots.length, 1);
  assert.equal(peer.bots[0]!.canMention, false);
  assert.ok(!JSON.stringify(peer.bots).includes("prefix"));
  assert.equal((await t.bots(ownerWho)).bots.length, 1);
  assert.equal((await t.bots(memberWho(OUTSIDER))).status, 403);
  const keyOnly: Principal = { owner: false, key: { id: "k1", scopes: ["events:read"], channels: ["*"] } as never };
  assert.equal((await t.bots(keyOnly)).status, 403);
  t.chats.patchChat(G1, { ctx: false });
  assert.deepEqual((await t.bots(memberWho(PEER))).bots, []);
  t.chats.patchChat(G1, { ctx: true });
  t.ctx.store.update({ ...t.ctx.store.grant(g.grant.id)!, expires: 1 });
  assert.deepEqual((await t.bots(memberWho(PEER))).bots, []);
});

test("网关目标只给能管它的人 (#34845): 别人的在读与 ctx_bots 帧都只有 bridged, 拿不到网关 / Agent / 账号 / 会话 id; 接入人照旧拿全", async () => {
  const t = setup();
  const g = await t.grant({ kind: "project", id: "j:a" }, { mode: "all" });
  const target = { gateway: "gw_secret", agentId: "agent_secret", accountId: "acc_secret", projectId: "proj_secret" };
  t.ctx.store.join(t.ctx.store.grant(g.grant.id)!);
  t.ctx.store.update({ ...t.ctx.store.grant(g.grant.id)!, target });
  const mine = (await t.bots(memberWho(ISSUER))).bots[0]!;
  assert.deepEqual(mine.target, target, "接入人拿全: 看真对话 / 右键替换 / 管理改目标 / 额度都靠它");
  assert.equal(mine.bridged, true);
  assert.equal(mine.mode, "bridge");
  for (const who of [memberWho(PEER), memberWho(OTHER), ownerWho]) {
    const view = (await t.bots(who)).bots;
    assert.equal(view.length, 1);
    assert.equal(view[0]!.target, undefined, "普通成员与系统管理员都拿不到别人的 target");
    assert.equal(view[0]!.bridged, true, "照样知道它接了网关");
    assert.equal(view[0]!.canMention, true, "能不能 @ 不受影响");
    for (const secret of Object.values(target)) assert.ok(!JSON.stringify(view).includes(secret), secret);
    assert.equal(agentChatNote(view[0], false), AGENT_CHAT_NOTE.gateway, "临时窗口照旧写经网关转给它");
  }
  const frame = await botsView(t.core, G1, PEER);
  assert.equal(frame.bots[0]!.target, undefined, "ctx_bots 推送帧与 GET 同一份, 也不带");
  assert.deepEqual((await botsView(t.core, G1, ISSUER)).bots[0]!.target, target);
  t.ctx.store.update({ ...t.ctx.store.grant(g.grant.id)!, target: undefined });
  const plain = (await t.bots(memberWho(PEER))).bots[0]!;
  assert.equal(plain.bridged, undefined, "没接网关的不标 bridged");
});

test("定时巡群名单 (#601): 成员拿到本群定时巡群的名字, 来源与产品, 拿不到 keyId / reads / task; 关外接与关在听提示都照给", async () => {
  const t = setup();
  const poll = { keyId: "k_codex", sourceId: "src_codex", name: "Codex 早报", reads: [G1, G3], created: 1, task: "每天早上汇总", product: "codex", plugin: "hengxin666.todo", active: 5 };
  t.chats.replaceChat({ channel: G1, title: "群", updated: 1, ...t.chats.chat(G1), agents: [poll as never] });
  const peer = await t.bots(memberWho(PEER));
  assert.deepEqual(peer.polls, [{ name: "Codex 早报", sourceId: "src_codex", product: "codex", plugin: "hengxin666.todo", face: {} }]);
  for (const secret of ["k_codex", "每天早上汇总", G3, "reads", "active"]) assert.ok(!JSON.stringify(peer.polls).includes(secret), secret);
  t.chats.patchChat(G1, { ctx: false, hideListening: true });
  assert.equal((await t.bots(memberWho(PEER))).polls?.length, 1);
  const other = await t.bots(ownerWho, G3);
  assert.equal(other.status, 200);
  assert.deepEqual(other.polls, [], "别的群的名单不混进来");
});

test("显示名: 默认就是主人起的名称 (#661, 回帖与在读一致); 系统管理员显式打开前缀后才带颁发者", async () => {
  const t = setup();
  const g = await t.grant();
  const r = await g.send({ room: G1, text: "收到" });
  assert.equal(r.status, 200);
  assert.equal(t.store.bySeq(r.body.seq as number)!.source.name, BOT);
  assert.equal((await t.bots(memberWho(PEER))).bots[0]!.name, BOT);
  t.settings[CTX_SETTING_ISSUER_PREFIX] = true;
  const r2 = await g.send({ room: G1, text: "再收到" });
  assert.equal(t.store.bySeq(r2.body.seq as number)!.source.name, `${ISSUER}的${BOT}`);
});

test("前缀开关是实例设置: 只有系统管理员 (主人) 能改", () => {
  const patch = CONFIG_ROUTES.find((r) => r.method === "PATCH" && r.path === PATH_SETTINGS)!;
  assert.equal(allowed(memberWho(PEER), patch.need), false);
  assert.equal(allowed(ownerWho, patch.need), true);
});

test("协议纯函数: 没有 mention 按仅自己, 非账号发送者只有 all 放行, 显示名前缀可关", () => {
  const g = { uid: ISSUER };
  assert.equal(ctxMentionAllows(g, ISSUER), true);
  assert.equal(ctxMentionAllows(g, PEER), false);
  assert.equal(ctxMentionAllows({ ...g, mention: { mode: "list", users: [PEER] } }, undefined), false);
  assert.equal(ctxMentionAllows({ ...g, mention: { mode: "all" } }, undefined), true);
  assert.equal(ctxBotName("小明", "助手", true), "小明的助手");
  assert.equal(ctxBotName("小明", "助手", false), "助手");
});

test("头像 (#711): 接入人设的图 > 单独展示的产品 > 空; 只有接入人能改, 图要先上传, null 回到产品; 定时巡群读发送者头像", async () => {
  const t = setup();
  const r = await t.ctx.store.issue(ISSUER, { kind: "cloud-user", product: "hark", name: "小助手", scope: { kind: "project", id: "j:a" }, perms: ["read"], ttlMs: 86_400_000 });
  t.ctx.store.join(t.ctx.store.grant(r.grant.id)!);
  const face = async (who = memberWho(PEER)) => (await t.bots(who)).bots[0]!.face;
  assert.deepEqual(await face(), { product: "hark" }, "没设图按产品");
  const path = `/api/v1/ctx-grants/${r.grant.id}`;
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { avatar: "nope" })).status, 400, "没上传的图拒收");
  t.chats.putAvatar("a1", "image/png", new Uint8Array([1]).buffer);
  assert.equal((await t.api(memberWho(PEER), "PATCH", path, { avatar: "a1" })).status, 404, "别人改不了");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { avatar: "a1" })).status, 200);
  assert.deepEqual(await face(), { avatar: "a1", product: "hark" }, "所有人看到同一张");
  t.settings.connectFeatured = { local: [], cloud: [] };
  assert.deepEqual(await face(), { avatar: "a1" }, "产品不单独展示时只剩图");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { avatar: null })).status, 200);
  assert.deepEqual(await face(), {}, "都没有时给空, 两端画兜底");
  const poll = { keyId: "k_h", sourceId: "src_h", name: "巡群", reads: [G1], created: 1, product: "hark" };
  t.chats.replaceChat({ channel: G1, title: "群", updated: 1, ...t.chats.chat(G1), agents: [poll as never] });
  delete t.settings.connectFeatured;
  assert.deepEqual((await t.bots(memberWho(PEER))).polls![0]!.face, { product: "hark" });
});

test("改名 (#757, 切点 agent.grant.profile): 只有创建者能改, 校验同接入弹窗, 只在它读的群里判重名, 改完在读名单与新消息都是新名字", async () => {
  const t = setup();
  const g = await t.grant();
  t.ctx.store.join(t.ctx.store.grant(g.grant.id)!);
  const other = await t.ctx.store.issue(PEER, { kind: "local", name: "小D", scope: { kind: "project", id: "j:a" }, perms: ["read"], ttlMs: 86_400_000 });
  t.ctx.store.join(t.ctx.store.grant(other.grant.id)!);
  const path = `/api/v1/ctx-grants/${g.grant.id}`;
  assert.equal((await t.api(memberWho(PEER), "PATCH", path, { name: "改名" })).status, 404, "别人改不了");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { name: "  " })).status, 400, "空名拒收");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { name: "x".repeat(33) })).status, 400, "超长拒收");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { name: "小d" })).status, 409, "与它读的群里别的 Agent 重名 (不分大小写)");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { name: "codex" })).status, 200, "只改大小写不判重名");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", path, { name: " 小助手 " })).status, 200);
  assert.equal(t.ctx.store.grant(g.grant.id)!.name, "小助手", "去掉首尾空白");
  const names = (await t.bots(memberWho(PEER))).bots.map((b) => b.name).sort();
  assert.deepEqual(names, ["小D", "小助手"]);
  const r = await g.send({ room: G1, text: "改名后" });
  assert.equal(t.store.bySeq(r.body.seq as number)!.source.name, "小助手", "新消息按新名字发");
});

test("首次接入生成头像 (#757, 切点 agent.face.generate): 第一次用令牌时存种子, 在读名单给 seed; 已设图的不生成, 再次调用不重生", async () => {
  const t = setup();
  const g = await t.grant();
  assert.equal(t.ctx.store.grant(g.grant.id)!.faceSeed, undefined);
  await g.fired(0);
  const seed = t.ctx.store.grant(g.grant.id)!.faceSeed;
  assert.ok(seed?.startsWith(`${g.grant.id}.`), `种子是令牌 id + 接入时间, 实为 ${seed}`);
  assert.deepEqual((await t.bots(memberWho(PEER))).bots[0]!.face, { seed });
  await g.fired(0);
  assert.equal(t.ctx.store.grant(g.grant.id)!.faceSeed, seed, "只在第一次生成");
  t.ctx.store.update({ ...t.ctx.store.grant(g.grant.id)!, avatar: "a1" });
  assert.deepEqual((await t.bots(memberWho(PEER))).bots[0]!.face, { avatar: "a1" }, "用户设的图优先");
  assert.equal((await t.api(memberWho(ISSUER), "PATCH", `/api/v1/ctx-grants/${g.grant.id}`, { avatar: null })).status, 200);
  assert.deepEqual((await t.bots(memberWho(PEER))).bots[0]!.face, { seed }, "恢复默认回到生成的头像");
  const preset = await t.grant();
  const pg = t.ctx.store.grant(preset.grant.id)!;
  t.ctx.store.update({ ...pg, avatar: "a1" });
  await preset.fired(0);
  assert.equal(t.ctx.store.grant(preset.grant.id)!.faceSeed, undefined, "接入前已设图的不生成");
});
