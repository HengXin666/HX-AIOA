import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type CloudMessage, type CtxGrantTarget, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { BRIDGE_POLL_MS, MEDIA_GIVE_UP_MS, fireBridge, watchBridge, type BridgeWatch } from "../src/cloud-agent/bridge-watch";
import { normalizeMessage, turnParts } from "../src/cloud-agent/render";
import { WatchStore } from "../src/cloud-agent/watch";
import { CtxService } from "../src/ctx/service";
import { FileStore } from "../src/files/store";
import type { Envelope, MsgCard } from "@hx-aioa/protocol";
import { OWNER_UID, chatCore } from "./chat-core";

// #696 #687: 桥接回复里的图片 / 文件存成群文件, 按网关顺序装进这一回合的回合卡 (一回合一条消息); 取不到或超限的卡上只留名字
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const BASE = "https://cloud.test";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const MB = 1024 * 1024;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const tick = () => new Promise((r) => setTimeout(r, 20));

type Upstream = Record<string, { status: number; type?: string; size?: number; len?: number }>;

async function setup(upstream: Upstream) {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const objs = new Map<string, Uint8Array>();
  const bucket = {
    put: async (id: string, body: Uint8Array) => (objs.set(id, body), { size: body.byteLength }),
    get: async (id: string) => (objs.has(id) ? { arrayBuffer: async () => objs.get(id)!.slice().buffer } : null),
  };
  const files = new FileStore(t.sql, bucket as never, undefined);
  const gateway = { plugin: "test", run: async (x: { projectId?: string }) => ({ accountId: "acc", projectId: x.projectId, messageId: "m1" }) };
  Object.assign(t.core, { ctx, files, config: { settings: async () => ({}) }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  Object.assign(t.core.pipeline, { files });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 });
  ctx.store.update({ ...ctx.store.grant(r.grant.id)!, target: TARGET });
  ctx.store.join(ctx.store.grant(r.grant.id)!);
  const hark = r.grant.id;
  const input = messageInput({ text: "@Hark 出个布局图" }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(hark)] });
  await t.core.pipeline.fromInput(input, { source: { id: `user:${PEER}`, name: PEER, type: "user" }, by: PEER } as never, ROUTE_ROOM);
  await tick();
  // 上游附件接口: ref -> 状态, 类型, 实际字节数, 报的长度
  const fetched: string[] = [];
  const svc = {
    direct: async () => ({ base: BASE, token: "tk" }),
    fetch: async (url: string) => {
      const ref = new URL(url).searchParams.get("ref") ?? "";
      fetched.push(ref);
      const u = upstream[ref] ?? { status: 404 };
      const body = u.status === 200 ? new Uint8Array(u.size ?? 4).fill(7) : null;
      const headers: Record<string, string> = { "content-type": u.type ?? "image/png" };
      if (u.len !== undefined || body) headers["content-length"] = String(u.len ?? body!.byteLength);
      return new Response(body, { status: u.status, headers });
    },
  };
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", raw: Record<string, unknown>) => msgs.push(normalizeMessage({ id, role, createdAt: msgs.length + 1, ...raw }, { gateway: "gw", base: BASE, accountId: "acc" }));
  const store = new WatchStore<BridgeWatch>();
  const pctx = { core: () => t.core, timers: { set: async () => undefined, clear: async () => undefined } } as never;
  add("m1", "user", { text: "转发" });
  add("r1", "assistant", { text: "先画一下" });
  await ctx.bridged("gw", "m1", [{ type: "markdown", text: "先画一下" }], true);
  const t0 = Date.now();
  await watchBridge(store, pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: t0 }, t0);
  const fire = (at = t0 + BRIDGE_POLL_MS) => fireBridge(() => ({ ...svc, messages: async () => msgs }) as never, store, pctx, at);
  // 回合卡; 落定时另发的回执 (#1209) 是普通消息, 不算
  const mine = () => t.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 50).filter((e) => e.source?.id === `ctx:${hark}` && e.kind === "event" && !!e.data.card);
  const card = (): MsgCard => {
    const all = mine();
    assert.equal(all.length, 1, "一回合只有一张卡");
    return (all[0] as Extract<Envelope, { kind: "event" }>).data.card!;
  };
  const face = () => {
    const f = card().face!;
    return { state: f.state.label, facts: f.facts.map((x) => `${x.label} ${x.value}`) };
  };
  return { add, fire, mine, card, face, ctx, files, objs, fetched, store, pctx, t0, upstream };
}

const pic = (ref: string, name: string) => ({ kind: "image", path: ref, name, mimeType: "image/png" });

// 卡上部件的简写: 正文写原文, 附件写 [图片|文件] 名字 (存成文件的加 *, 还在取的加 …)
const shape = (c: MsgCard): string[] => c.parts.map((p) => (p.type === "markdown" ? p.text : p.type === "media" ? p.media.map((m) => `${m.caption ? `${m.caption} ` : ""}[${m.kind === "image" ? "图片" : "文件"}] ${m.name ?? ""}${m.file ? "*" : ""}${m.wait ? "…" : ""}`).join(" | ") : p.type));

test("回合卡顺序 (#687): 正文与图片按网关原始顺序排在同一条消息里, 同一附件只存一次只显示一次, 文件引用记上", async () => {
  const k = await setup({ "harkatt://a/layout-v4.png": { status: 200, size: 5 }, "harkatt://a/b.png": { status: 200, size: 6 } });
  k.add("r2", "assistant", { text: "画好了", media: [pic("harkatt://a/layout-v4.png", "layout-v4.png"), pic("harkatt://a/layout-v4.png", "layout-v4.png")] });
  k.add("r3", "assistant", { text: "再来一张对比", media: [pic("harkatt://a/b.png", "b.png")] });
  k.add("r4", "assistant", { media: [pic("harkatt://a/layout-v4.png", "layout-v4.png")] });
  k.add("r5", "assistant", { text: "结论: 用 B" });
  await k.fire();
  const c = k.card();
  assert.deepEqual(shape(c), ["先画一下", "画好了 [图片] layout-v4.png* | 再来一张对比 [图片] b.png*", "结论: 用 B"], "不再把正文并成一段; 每条回复里图前的一句成了图的说明, 连着的图聚成一组");
  assert.equal(c.state, "going", "盯梢还在, 卡是进行中");
  const f = c.parts.flatMap((p) => (p.type === "media" ? p.media : []))[0]!.file!;
  assert.equal(f.mime, "image/png");
  assert.deepEqual(await k.files.bytes(f.id), new Uint8Array(5).fill(7), "字节经代理取回存进 AIOA 文件");
  assert.equal(k.files.row(f.id)!.grp, G1, "存在本群");
  assert.equal(k.files.row(f.id)!.refs, 1, "卡里的文件记作被这条消息引用, 不会当孤儿清掉");
  assert.equal(k.objs.size, 2, "同一附件只存一次");
  assert.deepEqual(k.face(), { state: "工作中", facts: ["文字 2 段", "图片 2 张"] });
});

test("回合卡定稿 (#687): 盯梢停了卡改成已停下 (#2422 不写已完成), 带用时", async () => {
  const k = await setup({});
  await k.ctx.bridgeEnd("gw", "m1");
  const c = k.card();
  assert.equal(c.state, "done");
  assert.match(c.face?.state.label ?? "", /^已停下/);
  assert.equal(c.face?.live, undefined, "定稿后没有进行中一行");
  assert.ok(c.face?.facts.some((x) => x.label === "用时"), "定稿写用时");
});

test("回复里的图片 (#696): 超过 10 MB 不存, 卡上只留名字", async () => {
  const k = await setup({ "harkatt://a/big.png": { status: 200, size: 4, len: 10 * MB + 1 } });
  k.add("r2", "assistant", { media: [pic("harkatt://a/big.png", "big.png")] });
  await k.fire();
  assert.deepEqual(shape(k.card()), ["先画一下", "[图片] big.png"]);
  assert.equal(k.objs.size, 0);
});

test("回复里的附件 (#696): 类型不允许的只留名字, 上游 404 (可能还在生成) 留着正在取, 能取的照常存成文件, 顺序不变; 10 分钟还取不到才写没取到", async () => {
  const k = await setup({ "harkatt://a/r.pdf": { status: 200, type: "application/pdf", size: 3 }, "harkatt://a/x.html": { status: 200, type: "text/html", size: 3 } });
  k.add("r2", "assistant", { text: "见附件", media: [pic("harkatt://a/gone.png", "gone.png"), { kind: "file", path: "harkatt://a/r.pdf", name: "r.pdf", mimeType: "application/pdf" }, { kind: "file", path: "harkatt://a/x.html", name: "x.html" }] });
  await k.fire();
  assert.deepEqual(shape(k.card()), ["先画一下", "见附件 [图片] gone.png… | [文件] r.pdf* | [文件] x.html"]);
  const w = k.store.list()[0]!;
  assert.equal(w.mediaAt, k.t0 + BRIDGE_POLL_MS + 5_000, "5 秒后再取");
  assert.equal(w.next, w.mediaAt, "闹钟按早的那个");
  await k.ctx.bridgeEnd("gw", "m1");
  assert.deepEqual(shape(k.card()), ["先画一下", "见附件 [图片] gone.png | [文件] r.pdf* | [文件] x.html"], "定稿时还在取的写取不到");
});

test("上游晚生成的图 (#713): 先 404 时占位留着正在取并退避再取, 生成好后原地换成图; 回复已盯完也等附件取完再定稿; 一直取不到 10 分钟后写没取到", async () => {
  const k = await setup({});
  k.add("r2", "assistant", { text: "图来了", media: [pic("harkatt://a/late.png", "late.png"), pic("harkatt://a/never.png", "never.png")] });
  await k.fire();
  assert.deepEqual(shape(k.card()), ["先画一下", "图来了 [图片] late.png… | [图片] never.png…"]);
  assert.deepEqual(k.store.list()[0]!.media?.map((m) => m.name), ["late.png", "never.png"], "记进待取, 重启后照样续");
  // 下一条用户消息: 回复盯完, 但附件还在取, 不定稿
  k.add("m2", "user", { text: "好的" });
  let at = k.store.list()[0]!.poll!;
  await k.fire(at);
  assert.equal(k.card().state, "going", "附件没取完不定稿");
  assert.equal(k.store.list()[0]!.done, true);
  assert.equal(k.store.list()[0]!.poll, undefined, "不再取会话");
  k.upstream["harkatt://a/late.png"] = { status: 200, size: 3 };
  at = k.store.list()[0]!.next;
  await k.fire(at);
  assert.deepEqual(shape(k.card()), ["先画一下", "图来了 [图片] late.png* | [图片] never.png…"], "生成好了原地换成图");
  assert.equal(k.store.list()[0]!.mediaAt! - at, 20_000, "每取一次退一档 (5, 10, 20 秒...)");
  at = k.t0 + BRIDGE_POLL_MS + MEDIA_GIVE_UP_MS;
  await k.fire(at);
  assert.deepEqual(shape(k.card()), ["先画一下", "图来了 [图片] late.png* | [图片] never.png"], "10 分钟还取不到写没取到");
  assert.equal(k.card().state, "done", "附件都有结果了才定稿");
  assert.equal(k.store.list().length, 0);
});

test("首段带图: 回调只上占位不取字节 (网关回调 10 秒就断), 盯梢 1 秒后存成群文件原地换掉占位, 不重复", async () => {
  const k = await setup({ "harkatt://a/p.png": { status: 200, size: 3 } });
  const msg = normalizeMessage({ id: "x", role: "assistant", text: "先看这张", media: [pic("harkatt://a/p.png", "p.png")] }, { gateway: "gw", base: BASE, accountId: "acc" });
  await k.ctx.bridgeMore("gw", "m1", { op: "append", parts: turnParts([msg]) });
  assert.deepEqual(shape(k.card()), ["先画一下", "先看这张 [图片] p.png…"], "回调时只有占位");
  await watchBridge(k.store, k.pctx, { uid: ISSUER, gateway: "gw", mid: "m1", agentId: "a1", cur: "r1", seen: k.t0, media: msg.media }, k.t0);
  assert.equal(k.store.list()[0]!.next, k.t0 + 1000, "带附件第一次 1 秒后就取");
  assert.deepEqual(k.fetched, [], "登记时不取字节");
  await k.fire();
  assert.deepEqual(k.fetched, ["harkatt://a/p.png"]);
  assert.deepEqual(shape(k.card()), ["先画一下", "先看这张 [图片] p.png*"], "占位原地换成图片, 位置不动");
  assert.deepEqual(k.store.list()[0]?.media ?? [], [], "换过就清掉");
});

test("回复正文里的 Markdown 图片 (Agent 贴链接而不是 media): 抽成附件, 正文删掉图片语法, 同名文字不动", () => {
  const m = normalizeMessage({ id: "r", role: "assistant", text: "看 A 图\n\n![布局 A](harkatt://a/A.png)\n\n![](https://cdn.test/b.png \"b\")\n\n完" }, { gateway: "gw", base: BASE, accountId: "acc" });
  assert.equal(m.text, "看 A 图\n\n完");
  assert.deepEqual(m.media?.map((x) => [x.kind, x.name, x.url?.startsWith("https://cdn.test/") || x.url?.includes("ref=harkatt")]), [["image", "布局 A", true], ["image", "b.png", true]]);
  assert.equal(normalizeMessage({ id: "s", role: "assistant", text: "[链接](https://x.test) 与 ![本地](a.png)" }).media, undefined, "普通链接与相对路径不当附件");
});

test("回复里的网页链接 (#729): 上游放进 media 的 GitHub PR / 提交当正文链接, 不当附件去取, 卡上不出没取到", async () => {
  const k = await setup({ "harkatt://a/p.png": { status: 200, size: 3 } });
  k.add("r2", "assistant", { text: "#165 已合入", media: [{ kind: "file", path: "https://github.com/o/r/pull/165", name: "165" }, { kind: "file", path: "https://github.com/o/r/commit/ffa7a62", name: "ffa7a62" }, pic("harkatt://a/p.png", "p.png")] });
  await k.fire();
  assert.deepEqual(shape(k.card()), ["先画一下", "#165 已合入", "[165](https://github.com/o/r/pull/165)\n[ffa7a62](https://github.com/o/r/commit/ffa7a62)", "[图片] p.png*"]);
  assert.deepEqual(k.fetched, ["harkatt://a/p.png"], "只取真附件");
  const only = normalizeMessage({ id: "x", role: "assistant", media: [{ kind: "file", path: "https://github.com/o/r/pull/1", name: "1" }] });
  assert.equal(only.text, "[1](https://github.com/o/r/pull/1)");
  assert.equal(only.media, undefined);
  const keep = normalizeMessage({ id: "y", role: "assistant", media: [{ kind: "file", path: "https://bucket.s3.amazonaws.com/k?X-Amz-Signature=1", name: "k" }, { kind: "file", path: "https://x.org/a.pdf", name: "a.pdf" }] });
  assert.equal(keep.media?.length, 2, "签名直链与带扩展名的仍是附件");
});
