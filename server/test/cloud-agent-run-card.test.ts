import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER } from "./sdk-fixture";
import { memSql } from "./sql";

// 云 Agent 完成推送 (#685): 整轮聚合成一张卡片, 边回边原地更新, 只在第一次落定时响, 落定后的补发静默, 回调漏了靠跟进
const P = await import("@hx-aioa/protocol");
const { CloudAgentService } = await import("../src/cloud-agent/service");
const { syncRun, followAccount, followNext, FOLLOW_MAX_MS, FOLLOW_AFTER_DONE_MS, FOLLOW_STALE_MS } = await import("../src/cloud-agent/watch");
const { collectRun, runNotice, watchCursor, listId } = await import("../src/cloud-agent/render");

const env = { TOKEN_SECRET: "s3cret" } as never;
const T0 = Date.now();

function fakeCloud() {
  const msgs: Record<string, unknown>[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/api/v1", "")}`;
    if (k === "GET /health") return Response.json({ ok: true });
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [], accounts: {} } });
    if (k === "POST /accounts/a1/projects/p1/messages") return Response.json({ ok: true, accepted: true, messageId: "m1" });
    if (k === "GET /accounts/a1/projects/p1/messages") return Response.json({ ok: true, messages: msgs });
    return Response.json({ ok: false }, { status: 404 });
  };
  return { msgs, fetch: fetch as typeof globalThis.fetch };
}

/** 假宿主: pipeline 收下每次推送, 按去重键记住最新一条, currentNotice 照它读。 */
function fakeCore() {
  const posted: { input: any; route: any }[] = [];
  const byKey = new Map<string, any>();
  const core = {
    chats: { chat: () => null, patchChat: () => undefined },
    rooms: { member: () => true, add: () => undefined },
    users: { ownerId: () => OWNER },
    store: { byDedupe: (k: string) => byKey.get(k) ?? null },
    pipeline: {
      fromInput: async (input: any, o: any, route: any) => {
        posted.push({ input, route });
        byKey.set(`${o.source.id}|${input.dedupeKey}`, { kind: "event", data: input.data });
      },
    },
  };
  return { posted, core: core as never };
}

async function setup() {
  const cloud = fakeCloud();
  const s = new CloudAgentService(env, memSql(), "p_ca_gw", cloud.fetch, "p_ca_sent", "p_ca_dl", OWNER);
  const g = await s.add({ name: "VPS", base: "https://cloud.example.com", token: "t" }, T0);
  await s.sendToProject(g.id, "a1", "p1", "画一只猫");
  s.recordSent(g.id, { messageId: "m1", accountId: "a1", projectId: "p1", text: "画一只猫" }, T0);
  cloud.msgs.push({ id: "m1", role: "user", text: "画一只猫", createdAt: T0 });
  const row = () => s.store.cached(g.id, "m1")!;
  return { cloud, s, id: g.id, row, ...fakeCore() };
}
const rings = (posted: { route: any }[]) => posted.filter((p) => p.route.channels.includes("mipush")).length;
const live = (p: { input: any }) => p.input.data.live;

test("一轮: 文本 → 工具 → 文本加图片, 回调一条条到, 同一张卡片原地长, 只在整轮落定时响一次; 落定后的回调不重复", async () => {
  const { cloud, s, id, row, posted, core } = await setup();
  cloud.msgs.push({ id: "r1", role: "assistant", text: "我先找找参考图", createdAt: T0 + 1, jobStatus: "running" });
  assert.equal(await syncRun(s, core, row(), {}, T0 + 10), "going");
  assert.equal(posted.length, 1);
  // 进行中不常驻通知栏也不响, 只经长连原地更新 (#1149)
  assert.deepEqual(live(posted[0]!), { ongoing: false, silent: true });
  assert.equal(rings(posted), 0);
  const c0 = posted[0]!.input.data.card;
  assert.deepEqual({ state: c0.state, parts: c0.parts }, { state: "going", parts: [{ type: "markdown", text: "我先找找参考图" }] });
  // 段 (#861): 我发的那条一段, 它每条回复各一段 (带 id, 谁, 时间), 不再并成一段
  assert.deepEqual(c0.segs.map((g: any) => [g.id, g.role, g.who.name]), [["m1/ask", "user", "我"], [c0.segs[1].id, "assistant", c0.segs[1].who.name]]);
  assert.deepEqual(c0.segs[0].parts, [{ type: "markdown", text: "画一只猫" }]);

  cloud.msgs.push({ id: "r2", role: "assistant", text: "", createdAt: T0 + 2, toolCalls: [{ name: "web_search", status: "completed", summary: "3 条结果" }, { name: "generate_image", status: "running" }] });
  // 上游在第一条落定时就回调了 (messageId 带 hark_ 前缀, 对不上消息 id): 整轮还在跑, 不算完成, 内容也已画过, 不再写
  assert.equal(await syncRun(s, core, row(), {}, T0 + 20), "going");
  assert.equal(await syncRun(s, core, row(), { hook: { status: "done", messageId: "hark_r1", preview: "我先找找参考图" } }, T0 + 21), "going");
  assert.equal(posted.length, 2);
  assert.deepEqual(posted[1]!.input.data.card.parts[1], { type: "steps", steps: [{ name: "web_search", status: "done", summary: "3 条结果" }, { name: "generate_image", status: "running" }] });
  assert.equal((await s.runs(id))[0]!.status, "running");

  cloud.msgs[1]!.jobStatus = "completed";
  (cloud.msgs[2]!.toolCalls as any[])[1].status = "completed";
  cloud.msgs.push({ id: "r3", role: "assistant", text: "画好了, 橘猫", createdAt: T0 + 3, media: [{ kind: "image", path: "harkatt://cat.png", name: "cat.png", mimeType: "image/png" }] });
  assert.equal(await syncRun(s, core, row(), { hook: { status: "done", messageId: "hark_r3" } }, T0 + 30), "done");
  const done = posted[2]!;
  assert.deepEqual(live(done), { ongoing: false });
  assert.equal(rings(posted), 1);
  assert.equal(done.input.dedupeKey, posted[0]!.input.dedupeKey);
  const parts = done.input.data.card.parts;
  assert.deepEqual(parts.map((p: any) => p.type), ["markdown", "steps", "markdown", "media"]);
  assert.equal(parts[3].media[0].url, P.cloudMediaProxyUrl(id, "a1", "harkatt://cat.png"));
  assert.equal(parts[3].media[0].kind, "image");
  assert.deepEqual(done.input.data.card.segs.map((g: any) => [g.id, g.parts.map((p: any) => p.type)]), [["m1/ask", ["markdown"]], ["m1/r1", ["markdown"]], ["m1/r2", ["steps"]], ["m1/r3", ["markdown", "media"]]], "每条回复一段, 段 id 带这次发送 (#1835)");
  // 通知并进卡尾 (#1835): 落定记一条 已回复, 不再另发
  assert.deepEqual(done.input.data.card.tail.map((t: any) => [t.text, t.tone, t.run]), [['已回复 "画一只猫"', "success", "m1"]]);
  assert.match(done.input.data.summary, /^云 Agent 「云端」已回复:\n我先找找参考图\n画好了, 橘猫\n\[图片\] cat.png · 2 步操作$/);
  assert.equal((await s.runs(id))[0]!.status, "done");
  assert.equal((await s.runs(id))[0]!.replyId, "r3");

  // 晚到的同一轮回调: 内容没变, 不写不响
  await syncRun(s, core, row(), { hook: { status: "done", messageId: "hark_r3" } }, T0 + 40);
  assert.equal(posted.length, 3);
  // 落定后又补了一张图: 同一张卡片静默更新, 不新建, 不再响
  cloud.msgs.push({ id: "r4", role: "assistant", text: "", createdAt: T0 + 4, media: [{ kind: "image", path: "harkatt://cat2.png", name: "cat2.png" }] });
  assert.equal(await syncRun(s, core, row(), { hook: { status: "done", messageId: "hark_r4" } }, T0 + 50), "done");
  assert.equal(posted.length, 4);
  assert.deepEqual(live(posted[3]!), { ongoing: false, silent: true });
  assert.deepEqual(posted[3]!.route.channels, ["ws"]);
  assert.equal(posted[3]!.input.data.card.parts.at(-1).media.length, 2);
  assert.equal(rings(posted), 1);
  assert.equal(new Set(posted.map((p) => p.input.dedupeKey)).size, 1);
});

test("回调漏了: 定时跟进看到整轮落定且两次一样才算完成, 响一次; 下一条用户消息之后的不算这一轮", async () => {
  const { cloud, s, row, posted, core } = await setup();
  cloud.msgs.push({ id: "r1", role: "assistant", text: "好的", createdAt: T0 + 1 }, { id: "u2", role: "user", text: "再来", createdAt: T0 + 5 }, { id: "r9", role: "assistant", text: "别的轮", createdAt: T0 + 6 });
  assert.equal(await followAccount(s, core, [row()], T0 + 10_000), T0 + 10_000 + FOLLOW_STALE_MS, "回调前只按 5 分钟兜底");
  assert.equal(posted.at(-1)!.input.data.card.state, "going");
  await followAccount(s, core, [row()], T0 + 20_000);
  assert.equal(posted.at(-1)!.input.data.card.state, "done");
  assert.deepEqual(posted.at(-1)!.input.data.card.parts, [{ type: "markdown", text: "好的" }]);
  assert.equal(rings(posted), 1);
  assert.equal(posted.length, 2);
});

test("出错的回调: 卡片底部一行原因, 响一次; 超过 30 分钟还在跑的静默收尾", async () => {
  const a = await setup();
  a.cloud.msgs.push({ id: "r1", role: "assistant", text: "开始", createdAt: T0 + 1, jobStatus: "running" });
  assert.equal(await syncRun(a.s, a.core, a.row(), { hook: { status: "error", error: "额度用完" } }, T0 + 5), "error");
  const last = a.posted.at(-1)!.input.data;
  assert.deepEqual(last.card.parts.at(-1), { type: "note", tone: "danger", text: "额度用完" });
  assert.match(last.summary, /回复出错/);
  assert.equal(rings(a.posted), 1);
  assert.equal((await a.s.runs(a.id))[0]!.status, "error");

  const b = await setup();
  b.cloud.msgs.push({ id: "r1", role: "assistant", text: "还在画", createdAt: T0 + 1, jobStatus: "running" });
  await followAccount(b.s, b.core, [b.row()], T0 + 10_000);
  assert.equal(await followAccount(b.s, b.core, [b.row()], T0 + FOLLOW_MAX_MS + 1), undefined);
  assert.deepEqual(live(b.posted.at(-1)!), { ongoing: false, silent: true });
  assert.match(b.posted.at(-1)!.input.data.summary, /超过 30 分钟还没回完/);
  assert.equal(rings(b.posted), 0);
});

test("跟进节奏: 回调前每 5 分钟兜底一次, 落定后每分钟跟 10 分钟, 30 分钟封顶", () => {
  const r = (status: string, doneAt?: number) => ({ at: 0, status, ...(doneAt === undefined ? {} : { doneAt }) });
  assert.equal(followNext(r("running"), 5_000), 5_000 + FOLLOW_STALE_MS);
  assert.equal(followNext(r("running"), 28 * 60_000), FOLLOW_MAX_MS, "不越过时限");
  assert.equal(followNext(r("running"), FOLLOW_MAX_MS), undefined);
  assert.equal(followNext(r("done", 60_000), 90_000), 150_000, "落定后每分钟");
  assert.equal(followNext(r("done", 60_000), 60_000 + FOLLOW_AFTER_DONE_MS - 1)! > 0, true);
  assert.equal(followNext(r("done", 60_000), 60_000 + FOLLOW_AFTER_DONE_MS), undefined);
});

test("收一轮与画卡片: 发出的是回复本身也往前找到用户消息; 相邻工具并成一组; 卡片校验丢掉坏部件", () => {
  const m = (id: string, role: string, createdAt: number, extra: object = {}) => ({ id, role, text: "", blocks: [], createdAt, ...extra }) as any;
  const list = [m("u0", "user", 1), m("x", "assistant", 2), m("u1", "user", 3), m("resp", "assistant", 4), m("r2", "assistant", 5), m("u2", "user", 6)];
  assert.deepEqual(collectRun(list, "resp").map((x) => x.id), ["resp", "r2"]);
  assert.deepEqual(collectRun(list, "u1").map((x) => x.id), ["resp", "r2"]);
  assert.deepEqual(collectRun(list, "nope", "r2").map((x) => x.id), ["resp", "r2"]);
  assert.deepEqual(collectRun(list, "nope"), []);
  const tool = (name: string) => ({ type: "tool", name, status: "done" });
  const out = runNotice({ who: "Hark", quote: "q", state: "done", messages: [m("a", "assistant", 1, { blocks: [tool("t1")] }), m("b", "assistant", 2, { blocks: [tool("t2")], media: [{ kind: "file", name: "a.pdf" }] })] });
  assert.deepEqual(out.card.parts, [{ type: "steps", steps: [{ name: "t1", status: "done" }, { name: "t2", status: "done" }] }, { type: "media", media: [{ kind: "file", name: "a.pdf" }] }]);
  assert.equal(out.text, '云 Agent 「Hark」已回复:\n[文件] a.pdf · 2 步操作');
  assert.deepEqual(P.parseMsgCard({ state: "done", parts: [{ type: "media", media: [{ kind: "image", url: "javascript:x" }, { kind: "image", url: "//evil/a.png" }, { url: "/api/v1/x" }] }, { type: "bogus" }, { type: "markdown", text: " " }] }), {
    state: "done",
    parts: [{ type: "media", media: [{ kind: "file", url: "/api/v1/x" }] }],
  });
  assert.equal(typeof P.parseMsgCard({ state: "nope", parts: [] }), "string");
  assert.equal(typeof P.parseMsgCard({ state: "done", parts: Array(40).fill({ type: "markdown", text: "x".repeat(8000) }) }), "string");
});

test("回调 id 对消息列表: 原样有用原样, 多了来源前缀 (hark_) 去掉再找, 都没有为空", () => {
  const list = [{ id: "m1" }, { id: "r1" }, { id: "x_r2" }] as never[];
  assert.equal(listId(list, "r1"), "r1");
  assert.equal(listId(list, "hark_r1"), "r1");
  assert.equal(listId(list, "x_r2"), "x_r2");
  assert.equal(listId(list, "hark_r9"), "");
  assert.equal(listId(null, "r1"), "");
});

test("桥接盯梢的起始游标: 回调的 messageId 在会话里才用 (去掉 hark_ 前缀), 对不上从发出的那条续, 不因对不上停掉", () => {
  const list = [{ id: "m1" }, { id: "r1" }] as never[];
  assert.equal(watchCursor(list, "r1", "m1"), "r1");
  assert.equal(watchCursor(list, "hark_r1", "m1"), "r1");
  assert.equal(watchCursor(list, "hark_r9", "m1"), "m1");
  assert.equal(watchCursor(null, "r1", "m1"), "m1");
  assert.equal(watchCursor(list, "", "m1"), "m1");
});

test("同一会话再发一次 (#1835): 续在同一张卡上, 卡尾记 收到补充 与 已回复, 不再另起一条", async () => {
  const { cloud, s, id, row, posted, core } = await setup();
  cloud.msgs.push({ id: "r1", role: "assistant", text: "画好了", createdAt: T0 + 1 });
  assert.equal(await syncRun(s, core, row(), { hook: { status: "done", messageId: "r1" } }, T0 + 10), "done");
  s.recordSent(id, { messageId: "m2", accountId: "a1", projectId: "p1", text: "再画一只" }, T0 + 20);
  cloud.msgs.push({ id: "m2", role: "user", text: "再画一只", createdAt: T0 + 20 }, { id: "r2", role: "assistant", text: "第二只也好了", createdAt: T0 + 21 });
  const second = (s as any).store.cached(id, "m2");
  assert.equal(await syncRun(s, core, second, { hook: { status: "done", messageId: "r2" } }, T0 + 30), "done");
  const last = posted.at(-1)!;
  assert.equal(new Set(posted.map((p) => p.input.dedupeKey)).size, 1, "一个会话只有一张卡");
  assert.deepEqual(last.input.data.card.segs.map((g: any) => g.id), ["m1/ask", "m1/r1", "m2/ask", "m2/r2"]);
  assert.deepEqual(last.input.data.card.tail.map((t: any) => [t.text, t.run]), [['已回复 "画一只猫"', "m1"], ["收到补充, 继续做", "m2"], ['已回复 "再画一只"', "m2"]]);
});
