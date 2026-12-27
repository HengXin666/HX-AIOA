import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { REVIEW_AXIS, REVIEW_VIEW_CALL, USER_SOURCE_PREFIX, reviewHit, reviewMissing, todoBoardView, todoFocusView, todoChipsView, todoItemPath, type Envelope, type PluginView, type ViewNode, BOARD_CALL, TODO_BOARD_DEFAULT } from "@hx-aioa/protocol";
import { expectView } from "./expect-view";
import { memSql } from "./sql";

// 评审件 (#2025): 主人带关键词的话登记成待出图, 完整性门禁, 点头 / 驳回 / 重提, 待我评审队列与详情 (两端同一份插件界面)
const { PDataStore } = await import("../src/plugins/pdata");
const { TodoStore } = await import("../src/plugins/todos");
const { reviewOnMessage, move } = await import("../src/plugins/todo-review");
const { actItem, renderItem } = await import("../src/plugins/todo-item-view");
const { actBoard, rowsOf } = await import("../src/plugins/todo-board-view");

const ME = "u_heng";
const ROOM = "g_uiux";
const NOW = Date.UTC(2026, 11, 27, 5, 0);
const HOUR = 3_600_000;
const AGENT = "产品调研-小图";
const IMG = "https://raw.githubusercontent.com/HengXin666/hxoa-assets/abc/legend.png";
const FX_URL = new URL("../../protocol/fixtures/plugin-view/todo-review.json", import.meta.url);

function setup() {
  const sql = memSql();
  const todos = new TodoStore(sql, new PDataStore(sql), () => ME, (fn) => fn());
  const evs = new Map<string, Envelope>();
  const notes: string[] = [];
  const core = {
    users: { ownerId: () => ME, get: (id: string) => (id === ME ? { id, name: "Heng_Xin", display: "Heng_Xin" } : null) },
    chats: { chat: () => ({ channel: ROOM, title: "UI/UX产研大群", agents: [{ keyId: "k1", name: AGENT }] }) },
    store: { get: async (id: string) => evs.get(id) ?? null },
    sockets: { toAllClients: () => undefined, clients: () => [] },
    shares: { list: () => [] },
    l2a: { publish: () => undefined },
    toAccount: () => undefined,
  };
  const kv = new Map<string, unknown>();
  const ctx = {
    core: () => core,
    storage: { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) },
    shared: () => [],
    access: (uid: string, _t: string, _r: string, owner = uid) => (uid === owner ? "owner" : null),
    notify: async (_uid: string, n: { key?: string; title?: string }) => void notes.push(`+${n.key}`),
    unnotify: async (_uid: string, key: string) => (notes.push(`-${key}`), true),
  } as never;
  const svc = { todos, remind: { kick: () => undefined }, ctx } as never;
  let seq = 25000;
  const say = async (text: string, o: { bot?: boolean; at?: string[]; by?: string } = {}) => {
    seq += 1;
    const ev = { id: `e${seq}`, seq, ts: NOW - 20 * HOUR + seq, kind: "event", channel: ROOM, by: o.by ?? ME, mentions: o.at, source: o.bot ? { id: "ctx:x", type: "ctx", name: AGENT } : { id: `${USER_SOURCE_PREFIX}${o.by ?? ME}`, type: "user", name: "Heng_Xin" }, data: { title: text.split("\n")[0], summary: text, severity: "normal" } } as unknown as Envelope;
    evs.set(ev.id, ev);
    await reviewOnMessage(svc, { id: ev.id, kind: "event", channel: ROOM, source: ev.source.id });
    return seq;
  };
  return { svc, ctx, core, todos, say, notes };
}

const ref = (id: string) => ({ channel: ROOM, id });
const sections = (v: PluginView) => v.nodes.filter((n): n is Extract<ViewNode, { t: "section" }> => n.t === "section");
const flat = (ns: ViewNode[]): ViewNode[] => ns.flatMap((n) => [n, ...("nodes" in n && Array.isArray(n.nodes) ? flat(n.nodes as ViewNode[]) : [])]);
const ART = `${IMG}|实截\nhttps://raw.githubusercontent.com/HengXin666/hxoa-assets/abc/sketch.png|示意`;
const FULL = { art: ART, link: "https://github.com/HengXin666/HX-AIOA/issues/1818", opts: "点头: 按这版实现\n驳回: 写理由退回负责人" };

test("关键词与等级口径: 命中词表, 话里写 L 几照写, 没写按 L2, 带出 issue 号", () => {
  assert.deepEqual(reviewHit("活动页先出图给我看, L3"), { kw: "给我看", lv: 3 });
  assert.deepEqual(reviewHit("量化 #1736 的图例交了吗"), { kw: "图例", lv: 2, issue: 1736 });
  assert.equal(reviewHit("今天天气不错"), null);
  assert.equal(reviewHit("HTML5 的效果图")?.lv, 2);
});

test("登记: 只认主人本人的话, 绑原话 seq, 负责人取 @ 的 Agent, 进待出图; 机器人与没关键词的不登记", async () => {
  const { say, todos } = setup();
  await say("这个效果图先别动", { bot: true });
  await say("今天先这样");
  assert.equal(todos.all(ME).length, 0);
  const seq = await say("@产品调研-小图 评审件机制先出图给我看, L3", { at: ["agent:k1"] });
  const t = todos.get(ROOM, `rv-${seq}`)!;
  assert.equal(t.src, seq);
  assert.equal(t.review?.st, "draft");
  assert.equal(t.review?.lv, 3);
  assert.equal(t.review?.owner, AGENT);
  assert.equal(t.who, AGENT);
  assert.equal(t.review?.from[0]?.seq, seq);
  assert.equal(t.state, "open");
});

test("同一个 issue 再说一次: 追加原话, 不新建", async () => {
  const { say, todos } = setup();
  await say("#1739 活动页的图例给我看");
  await say("#1739 再补一张安卓的效果图");
  const all = todos.all(ME);
  assert.equal(all.length, 1);
  assert.equal(all[0]!.item.review?.from.length, 2);
});

test("完整性门禁: 空壳与没标实截/示意的图拦下并说缺什么; 齐了进待评审, 版本 +1, 提醒主人", async () => {
  const { svc, ctx, core, say, todos, notes } = setup();
  const seq = await say("@产品调研-小图 定版前给我看效果图", { at: ["agent:k1"] });
  const id = `rv-${seq}`;
  await assert.rejects(move(svc, core as never, ME, ROOM, todos.get(ROOM, id)!, "submit", {}, AGENT, false, NOW), /空壳不进待评审, 还缺: 图或提案本体, 直接链接.*决策选项/);
  await assert.rejects(actItem(svc, ME, REVIEW_VIEW_CALL.submit, { ...FULL, art: IMG }, ctx, ref(id), NOW), /每张图标明/);
  await actItem(svc, ME, REVIEW_VIEW_CALL.submit, FULL, ctx, ref(id), NOW);
  const t = todos.get(ROOM, id)!;
  assert.equal(t.review?.st, "pending");
  assert.equal(t.review?.ver, 1);
  assert.deepEqual(reviewMissing(t.review!), []);
  assert.deepEqual(notes, [`+review:${ROOM}:${id}`]);
});

test("点头只有主人本人: Agent 动作被拒, 主人界面点头后完成并撤提醒; 勾选不算评审", async () => {
  const { svc, ctx, core, say, todos, notes } = setup();
  const seq = await say("@产品调研-小图 图例给我看", { at: ["agent:k1"] });
  const id = `rv-${seq}`;
  await move(svc, core as never, ME, ROOM, todos.get(ROOM, id)!, "submit", { art: [{ url: IMG, real: true }], link: FULL.link, opts: ["点头", "驳回"] }, AGENT, false, NOW);
  await assert.rejects(move(svc, core as never, ME, ROOM, todos.get(ROOM, id)!, "approve", {}, AGENT, false, NOW), /只能主人本人/);
  assert.equal(todos.upsert(ROOM, [{ id, state: "done" }], NOW, ME) && todos.get(ROOM, id)!.state, "open");
  await assert.rejects(actBoard(svc, ME, BOARD_CALL.check, { id: `${ROOM}:${id}` }, ctx, undefined, NOW), /不算评审/);
  await actItem(svc, ME, REVIEW_VIEW_CALL.approve, {}, ctx, ref(id), NOW + HOUR);
  const t = todos.get(ROOM, id)!;
  assert.equal(t.review?.st, "approved");
  assert.equal(t.state, "done");
  assert.equal(notes.at(-1), `-review:${ROOM}:${id}`);
});

test("驳回: 必填理由, 退回原负责人; 重新提交要 diff, 留上一版, 回待评审", async () => {
  const { svc, ctx, say, todos } = setup();
  const seq = await say("@产品调研-小图 插件共享的效果图给我看", { at: ["agent:k1"] });
  const id = `rv-${seq}`;
  await actItem(svc, ME, REVIEW_VIEW_CALL.submit, FULL, ctx, ref(id), NOW);
  await assert.rejects(actItem(svc, ME, REVIEW_VIEW_CALL.reject, { why: " " }, ctx, ref(id), NOW), /要写理由/);
  await actItem(svc, ME, REVIEW_VIEW_CALL.reject, { why: "安卓图是手画的, 要实截" }, ctx, ref(id), NOW + HOUR);
  let t = todos.get(ROOM, id)!;
  assert.equal(t.review?.st, "rejected");
  assert.equal(t.who, AGENT);
  assert.equal(t.review?.log.at(-1)?.why, "安卓图是手画的, 要实截");
  await assert.rejects(actItem(svc, ME, REVIEW_VIEW_CALL.resubmit, { ...FULL }, ctx, ref(id), NOW), /diff/);
  await actItem(svc, ME, REVIEW_VIEW_CALL.resubmit, { ...FULL, art: `${IMG}|实截`, diff: "安卓换成 desktopTest 实截" }, ctx, ref(id), NOW + 2 * HOUR);
  t = todos.get(ROOM, id)!;
  assert.equal(t.review?.st, "pending");
  assert.equal(t.review?.ver, 2);
  assert.equal(t.review?.prev?.ver, 1);
  assert.equal(t.review?.prev?.art.length, 2);
});

test("界面: 待我评审看法按状态分栏, 别的看法有横幅, 详情有原话 / 图 / 链接 / 点头驳回, 重点卡与消息 chip 带评审状态; 写 fixture", async () => {
  const { svc, ctx, say, todos } = setup();
  const a = `rv-${await say("@产品调研-小图 量化功能的图例给我看, L3", { at: ["agent:k1"] })}`;
  const b = `rv-${await say("@产品调研-小图 活动页去留先出图", { at: ["agent:k1"] })}`;
  const c = `rv-${await say("@产品调研-小图 插件共享效果图给我看", { at: ["agent:k1"] })}`;
  await actItem(svc, ME, REVIEW_VIEW_CALL.submit, FULL, ctx, ref(a), NOW);
  await actItem(svc, ME, REVIEW_VIEW_CALL.submit, FULL, ctx, ref(c), NOW);
  await actItem(svc, ME, REVIEW_VIEW_CALL.reject, { why: "要实截" }, ctx, ref(c), NOW);
  todos.upsert("plugin-todo", [{ id: "x", title: "交电费" }], NOW, ME);
  const rows = rowsOf(svc, ME);
  const queue = todoBoardView({ rows, st: { ...TODO_BOARD_DEFAULT, axis: REVIEW_AXIS }, now: NOW });
  expectView(queue, { slot: "app.page" });
  assert.deepEqual(sections(queue).filter((s) => s.title?.match(/件$/)).map((s) => s.title), ["待评审 1 件", "待出图 1 件", "已驳回 1 件"]);
  const next = todoBoardView({ rows, st: TODO_BOARD_DEFAULT, now: NOW });
  const banner = next.nodes.find((n) => n.t === "banner") as Extract<ViewNode, { t: "banner" }>;
  assert.equal(banner.title, "待我评审 1 件");
  assert.equal(banner.action?.args?.axis, REVIEW_AXIS);
  const pend = renderItem(svc, ME, ctx, ref(a), NOW);
  expectView(pend, { slot: "app.page" });
  const all = flat(pend.nodes);
  assert.ok(all.some((n) => n.t === "image" && n.url === IMG));
  const arts = all.flatMap((n) => (n.t === "kv" ? n.items.map((x) => x.value) : []));
  assert.ok(arts.includes("实截对齐真实 UI") && arts.includes("简易示意·非权威"));
  assert.ok(all.some((n) => n.t === "link" && n.url.startsWith(`#/chat/${ROOM}/`)));
  assert.ok(all.some((n) => n.t === "actions" && n.items.some((x) => x.call === REVIEW_VIEW_CALL.approve)));
  const rej = renderItem(svc, ME, ctx, ref(c), NOW);
  expectView(rej, { slot: "app.page" });
  assert.ok(flat(rej.nodes).some((n) => n.t === "banner" && n.title?.includes(`已退回 ${AGENT}`)));
  const draft = renderItem(svc, ME, ctx, ref(b), NOW);
  const focus = todoFocusView(rows, NOW);
  expectView(focus, { slot: "overview.card" });
  assert.equal((focus.nodes[0] as Extract<ViewNode, { t: "list" }>).rows[0]?.badges?.[0]?.text, "待评审 L3");
  const chips = todoChipsView(rows, ROOM, NOW);
  assert.ok(JSON.stringify(chips).includes("评审件 待出图 · L2"));
  const reply = await actBoard(svc, ME, BOARD_CALL.open, { id: `${ROOM}:${a}` }, ctx, undefined, NOW);
  assert.equal(reply.go, `#/plugins/hengxin666.todo/hengxin666.todo.board/${todoItemPath(ref(a))}`);
  const fx = { queue, banner: next, pending: pend, rejected: rej, draft, focus };
  if (process.env.TODO_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  const saved = JSON.parse(readFileSync(FX_URL, "utf8")) as Record<string, PluginView>;
  assert.deepEqual(saved, JSON.parse(JSON.stringify(fx)));
});
