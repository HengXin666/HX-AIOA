import assert from "node:assert/strict";
import { test } from "node:test";
import { args, ctxApi, defaultJournal, field, parseJournal, planRoom, rollbackTarget, runBackfill, runRollback } from "../../tools/topic-state-backfill.mjs";

type T = { id: number; title: string; status: string; state?: string; card?: { now: string } };
type Call = [string, number, Record<string, unknown>];

function fake(rooms: Record<string, T[]>) {
  const calls: Call[] = [];
  const all = () => Object.values(rooms).flat();
  return {
    calls,
    rooms: async () => Object.keys(rooms),
    topics: async (room: string) => rooms[room]!.map((t) => ({ ...t })),
    topic: async (id: number) => {
      const t = all().find((x) => x.id === id);
      return t ? { ...t } : null;
    },
    patch: async (id: number, body: Record<string, unknown>) => {
      calls.push(["PATCH", id, body]);
      Object.assign(all().find((x) => x.id === id)!, body);
    },
  };
}

const quiet = () => {};
const sample = (): Record<string, T[]> => ({
  r1: [
    { id: 1, title: "等评审", status: "open", card: { now: "【待评审】PR 已开" } },
    { id: 2, title: "已有", status: "open", state: "doing", card: { now: "【待评审】" } },
    { id: 3, title: "外部", status: "open", card: { now: "等 主人 注册 OAuth" } },
    { id: 4, title: "结了", status: "done", card: { now: "【待评审】" } },
  ],
  r2: [{ id: 5, title: "在写", status: "open", card: { now: "继续写" } }],
});

test("预演不写, 数量按群与 state 汇总", async () => {
  const api = fake(sample());
  const r = await runBackfill(api, { rooms: [] }, quiet);
  assert.equal(api.calls.length, 0, "预演不 PATCH");
  assert.equal(r.total, 2);
  assert.deepEqual(r.states, { wait_owner: 1, wait_external: 1 });
  assert.deepEqual(r.rooms, { r1: { wait_owner: 1, wait_external: 1 } });
  assert.equal(r.open, 4, "进行中 4 个");
  assert.equal(r.had, 1, "已有 state 1 个");
  assert.equal(r.apply, false);
});

test("--apply 写并记回滚日志, 重跑不再写 (幂等)", async () => {
  const rooms = sample();
  const api = fake(rooms);
  const lines: Record<string, unknown>[] = [];
  const r = await runBackfill(api, { rooms: [], apply: true, record: (l: Record<string, unknown>) => lines.push(l) }, quiet);
  assert.equal(r.wrote, 2);
  assert.deepEqual(api.calls, [["PATCH", 1, { state: "wait_owner" }], ["PATCH", 3, { state: "wait_external" }]]);
  assert.deepEqual(lines.map((l) => [l.room, l.id, l.before, l.after]), [["r1", 1, null, "wait_owner"], ["r1", 3, null, "wait_external"]]);
  const again = await runBackfill(api, { rooms: [], apply: true, record: () => assert.fail("重跑不该写") }, quiet);
  assert.equal(again.total, 0);
  assert.equal(api.calls.length, 2, "重跑没有新 PATCH");
});

test("写前复核: 列出后被别人写了 state 的跳过", async () => {
  const rooms = sample();
  const api = fake(rooms);
  const topics = api.topics;
  api.topics = async (room: string) => {
    const list = await topics(room);
    if (room === "r1") rooms.r1![0]!.state = "verify";
    return list;
  };
  const r = await runBackfill(api, { rooms: ["r1"], apply: true }, quiet);
  assert.equal(r.raced, 1);
  assert.equal(r.wrote, 1);
  assert.equal(rooms.r1![0]!.state, "verify", "别人写的不被覆盖");
});

test("回滚: 只还原仍是回填写的值, 写前为空还原成 doing, 默认预演", async () => {
  const rooms = sample();
  const api = fake(rooms);
  const lines: Record<string, unknown>[] = [];
  await runBackfill(api, { rooms: [], apply: true, record: (l: Record<string, unknown>) => lines.push(l) }, quiet);
  rooms.r1![2]!.state = "verify";
  const text = lines.map((l) => JSON.stringify(l)).join("\n");
  const parsed = parseJournal(text);
  const dry = await runRollback(api, parsed, {}, quiet);
  assert.deepEqual([dry.would, dry.skipped, dry.wrote], [1, 1, 0]);
  assert.equal(rooms.r1![0]!.state, "wait_owner", "预演不写");
  const done = await runRollback(api, parsed, { apply: true }, quiet);
  assert.equal(done.wrote, 1);
  assert.equal(rooms.r1![0]!.state, "doing");
  assert.equal(rooms.r1![2]!.state, "verify", "被人改过的不动");
  assert.equal(rollbackTarget({ after: "wait_owner", before: "verify" }, { status: "open", state: "wait_owner" }), "verify");
  assert.equal(rollbackTarget({ after: "wait_owner", before: null }, { status: "done", state: "wait_owner" }), null);
  assert.equal(rollbackTarget({ after: "wait_owner", before: null }, null), null);
});

test("--doing 与参数, 默认日志路径不落家目录根", () => {
  assert.deepEqual(planRoom("r", [{ id: 9, title: "x", status: "open", card: { now: "继续" } }], { doing: true }).items.map((i: { state: string }) => i.state), ["doing"]);
  const o = args(["--room", "a", "--room", "b", "--apply", "--json", "--journal", "j.jsonl"]);
  assert.deepEqual([o.rooms, o.apply, o.json, o.journal], [["a", "b"], true, true, "j.jsonl"]);
  assert.throws(() => args(["--rollback"]), /后面要跟值/);
  assert.throws(() => args(["--x"]), /不认识/);
  assert.match(defaultJournal(new Date(0), { XDG_STATE_HOME: "/s" }), /^\/s\/hxaioa\/topic-state-backfill\/1970-01-01T00-00-00-000Z\.jsonl$/);
});

test("ctxApi 走外接令牌议题接口, 单个议题只取一条消息", async () => {
  const seen: string[] = [];
  const c = async (_cfg: unknown, m: string, p: string, body?: unknown) => {
    seen.push(`${m} ${p}${body ? " " + JSON.stringify(body) : ""}`);
    return p.includes("rooms") ? { rooms: [{ room: "r 1" }] } : p.includes("?room=") ? { topics: [] } : { topic: { id: 1 } };
  };
  const api = ctxApi({}, c);
  assert.deepEqual(await api.rooms(), ["r 1"]);
  await api.topics("r 1");
  assert.deepEqual(await api.topic(7), { id: 1 });
  await api.patch(7, { state: "doing" });
  assert.deepEqual(seen, ["GET /api/v1/ctx/rooms?format=json", "GET /api/v1/ctx/topics?room=r%201&format=json", "GET /api/v1/ctx/topics/7?limit=1&format=json", 'PATCH /api/v1/ctx/topics/7 {"state":"doing"}']);
});

test("读接口回文本 (cli call 交回 { error: 正文 }) 时报错, 不当空: 预演不会恒 0, 回滚不会全跳过", async () => {
  const text = async () => ({ error: "# 群 需求开发总群 (100008)\n议题 22 个" });
  const api = ctxApi({}, text);
  await assert.rejects(api.rooms(), /GET \/api\/v1\/ctx\/rooms\?format=json 回的不是 JSON \(缺 rooms\): # 群 需求开发总群/);
  await assert.rejects(api.topics("100008"), /缺 topics/);
  await assert.rejects(api.topic(7), /缺 topic/);
  await assert.rejects(runBackfill(api, args([]), () => {}), /回的不是 JSON/);
  await assert.rejects(runRollback(api, [{ room: "100008", id: 7, before: null, after: "wait_external" }], { apply: true }, () => {}), /缺 topic/);
  assert.deepEqual(field({ topics: [] }, "topics", "x"), []);
  assert.equal(field({ topic: null }, "topic", "x"), null, "接口明说没有 (null) 照旧当没有");
});
