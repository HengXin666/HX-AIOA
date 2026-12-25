import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { memSql } from "./sql";

// #1438: 同一串固定种子的操作在 SQLite 引擎上跑出的逐步结果; 改动前后摘要不变, 证明 SQLite 引擎语义没动
const { MAX_PDATA_ROWS, TODO_COLL, TODO_PLUGIN } = await import("@hx-aioa/protocol");
const { PDataStore } = await import("../src/plugins/pdata");
const { TODO_AT } = await import("../src/plugins/todo-remind");

type Store = InstanceType<typeof PDataStore>;
const P = TODO_PLUGIN;
const Q = "a.x";
const NOTES = "notes";
const T0 = Date.UTC(2027, 0, 1);
const MIN = 60_000;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 待办形状的 body: 一部分带截止与提醒, 进 due
function body(r: () => number, grp: string, k: number) {
  const due = r() < 0.6 ? T0 + Math.floor(r() * 600) * MIN : null;
  return { channel: grp, title: `t${k}`, state: r() < 0.2 ? "done" : "open", prio: 1 + Math.floor(r() * 3), created: 1, due, remind: due === null ? 0 : Math.floor(r() * 30) };
}

/** 跑一串操作, 返回每一步的结果; 两个引擎跑出来要逐步相等。 */
export function script(s: Store, seed = 1438): unknown[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const out: unknown[] = [];
  const revs: number[] = [0];
  const accts = ["u1", "u2"];
  const grps = ["c1", "c2", "c_%"];
  let now = T0 - 120 * MIN;
  let k = 0;
  const note = (tag: string, v: unknown) => {
    out.push([tag, v]);
    const rev = (v as { ok?: { rev: number } } | null)?.ok?.rev;
    if (rev) revs.push(rev);
  };
  const byId = (xs: { id: string }[]) => [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (let step = 0; step < 900; step++) {
    now += Math.floor(r() * 3) * MIN;
    const acct = pick(accts);
    const plugin = r() < 0.85 ? P : Q;
    const coll = r() < 0.8 ? TODO_COLL : NOTES;
    const grp = pick(grps);
    const id = `${grp}:${Math.floor(r() * 12)}`;
    const op = r();
    const cur = s.get(acct, plugin, coll, id);
    if (op < 0.4) {
      const mode = r();
      const ver = mode < 0.1 ? (cur?.ver ?? 0) + 1 : (cur?.ver ?? 0);
      const b = mode > 0.85 && cur && !cur.deleted ? cur.body : body(r, grp, k++);
      note("put", s.put(acct, plugin, coll, id, ver, b, now));
    } else if (op < 0.55) note("remove", s.remove(acct, plugin, coll, id, r() < 0.15 ? 99 : (cur?.ver ?? 0), now));
    else if (op < 0.62) note("get", cur);
    else if (op < 0.72) note("list", s.list(acct, plugin, coll, pick(revs), r() < 0.5 ? 1 + Math.floor(r() * 5) : undefined));
    else if (op < 0.8) note("prefix", byId(s.withPrefix(acct, plugin, coll, r() < 0.2 ? "" : `${grp}:`)));
    else if (op < 0.88) note("due", s.due(P, TODO_COLL, T0 + Math.floor(r() * 300 - 150) * MIN, T0 + Math.floor(r() * 600) * MIN, 1 + Math.floor(r() * 6), Math.floor(r() * 3)));
    else if (op < 0.93) note("rev", s.rev(acct, plugin));
    else if (op < 0.97) note("import", s.importRow(acct, plugin, coll, id, body(r, grp, k++), now - MIN));
    else note("allWith", s.allWith(P, TODO_COLL, ["channel"]).map((x) => [x.acct, x.item]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  }
  // 配额: 填满, 删几条, 再写回收墓碑, since 早于回收的回 reset
  const A = "u3";
  for (let i = 0; i < MAX_PDATA_ROWS; i++) s.put(A, P, TODO_COLL, `g:${i}`, 0, { channel: "g", title: "x", state: "open", prio: 2, created: 1, due: null, remind: 0 }, now);
  note("over", s.put(A, P, TODO_COLL, "g:over", 0, {}, now));
  for (const i of [5, 3, 9]) note("tomb", s.remove(A, P, TODO_COLL, `g:${i}`, 1, now));
  const tombRev = s.get(A, P, TODO_COLL, "g:5")!.rev;
  note("recycle", s.put(A, P, TODO_COLL, "g:new1", 0, { a: 1 }, now));
  note("recycle2", s.put(A, P, NOTES, "g:new2", 0, { a: 2 }, now));
  note("gone", s.get(A, P, TODO_COLL, "g:5"));
  note("stale", s.list(A, P, TODO_COLL, tombRev - 1, 3));
  note("fresh", s.list(A, P, TODO_COLL, tombRev + 1, 3));
  note("revive", s.put(A, P, TODO_COLL, "g:9", 2, { back: 1 }, now));
  note("full", s.put(A, P, TODO_COLL, "g:new3", 0, {}, now));
  note("full2", s.put(A, P, TODO_COLL, "g:new4", 0, {}, now));
  note("revA", s.rev(A, P));
  note("purge", s.purge(A, P));
  note("afterPurge", s.list(A, P, TODO_COLL, tombRev + 1));
  note("putAfter", s.put(A, P, TODO_COLL, "g:1", 0, { z: 1 }, now));
  note("revAfter", s.rev(A, P));
  note("drop", s.dropAccount("u2"));
  note("revU2", s.rev("u2", P));
  note("dueAll", s.due(P, TODO_COLL, 0, Number.MAX_SAFE_INTEGER, 1000));
  for (const a of ["u1", "u2"]) for (const c of [TODO_COLL, NOTES]) note("listAll", s.list(a, P, c, 0, 1000));
  note("putU2", s.put("u2", P, TODO_COLL, "c1:1", 0, { again: 1 }, now));
  return out;
}

export const digest = (steps: unknown[]) => createHash("sha256").update(JSON.stringify(steps)).digest("hex");

// 改动前在基线代码上跑出的摘要
const SQLITE_DIGEST = "bad81c79dfdb418685571f865a051af128181f82de089979b8f299f04b5b9be5";

test("SQLite 引擎: 固定种子操作序列的逐步结果与改动前一致", () => {
  const steps = script(new PDataStore(memSql(), { [P]: TODO_AT }));
  assert.ok(steps.length > 900);
  const kinds = new Set(steps.map((x) => (x as [string])[0]));
  for (const k of ["put", "remove", "list", "prefix", "due", "rev", "import", "allWith", "recycle", "stale", "purge", "drop"]) assert.ok(kinds.has(k), k);
  const conflicts = steps.filter((x) => (x as [string, { conflict?: unknown }])[1]?.conflict !== undefined).length;
  assert.ok(conflicts > 10, `409 至少几次: ${conflicts}`);
  if (SQLITE_DIGEST) assert.equal(digest(steps), SQLITE_DIGEST);
  else console.log("SQLITE_DIGEST", digest(steps));
});

const { fakeD1 } = await import("./d1-fake");
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

// 待办插件存 D1 (内存引擎), 别的插件 (Q) 仍在 Hub SQLite: 同一串操作逐步结果与纯 SQLite 完全相等
async function memStore(d1 = fakeD1()) {
  const s = new PDataStore(memSql(), { [P]: TODO_AT }, { db: d1.d1, hub: "", plugins: [P], cache: null });
  await s.load();
  return { s, d1 };
}

test("内存引擎与 SQLite 引擎逐步结果完全相等 (ver, rev, 409, 墓碑, 回收, reset, due, 清除, 删号)", async () => {
  // node:sqlite 的行是无原型对象, 按 JSON 比
  const base = plain(script(new PDataStore(memSql(), { [P]: TODO_AT })));
  const { s } = await memStore();
  const steps = plain(script(s));
  assert.equal(steps.length, base.length);
  for (let i = 0; i < base.length; i++) assert.deepEqual(steps[i], base[i], `第 ${i} 步 ${(base[i] as [string])[0]}`);
});

test("落 D1 后冷装入: 新实例从同一个 D1 装回, 每个账号与集合的整份, rev, due 都与内存一致", async () => {
  const { s, d1 } = await memStore();
  script(s);
  await s.settle();
  const { s: back } = await memStore(d1);
  const view = (x: Store) => [
    ...["u1", "u2", "u3"].flatMap((a) => [TODO_COLL, NOTES].flatMap((c) => [x.list(a, P, c, 0, 1000), x.withPrefix(a, P, c, ""), x.rev(a, P)])),
    x.due(P, TODO_COLL, 0, Number.MAX_SAFE_INTEGER, 1000),
  ];
  assert.deepEqual(plain(view(back)), plain(view(s)));
  const next = back.put("u3", P, TODO_COLL, "g:1", 1, { n: 1 });
  assert.ok("ok" in next && next.ok.ver === 2 && next.ok.rev === s.rev("u3", P) + 1, "装回后接着写, ver 与 rev 接得上");
});
