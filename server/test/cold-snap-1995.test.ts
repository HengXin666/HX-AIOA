import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatStore } from "../src/chat-store";
import { PlaceStore } from "../src/projects/places";
import { RoomStore } from "../src/rooms";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #1995: 群资料, 群位置冷装读整份快照 1 行; 写后换实例与整表读一致
const tableMetas = (raw: SqlStorage) => raw.exec<{ channel: string; body: string }>("SELECT channel, body FROM chat_meta").toArray().map((r) => [r.channel, r.body]);
const tablePlaces = (raw: SqlStorage) => raw.exec("SELECT * FROM chat_place ORDER BY ord, channel").toArray().map((r) => ({ ...r }));

test("#1995 群资料: 冷唤醒读快照 1 行不整表读, 版本与顺序同整表; 写资料, 删行后换实例照旧一致", () => {
  const raw = memSql();
  const w = new ChatStore(raw);
  for (let i = 0; i < 40; i++) w.replaceChat({ channel: `g${(i * 7) % 40}`, title: `t${i}`, updated: i });
  const cold = (why: string, rev = w.rev()) => {
    const m = meteredSql(raw);
    const s = new ChatStore(m.sql);
    m.reset();
    assert.equal(s.rev(), rev, `${why} 版本同写的实例 (删掉最大版本那行后也不回退)`);
    assert.deepEqual(s.chats().map((c) => [c.channel, JSON.stringify(c)]), tableMetas(raw).map(([c, b]) => [c, JSON.stringify(JSON.parse(b!))]), `${why} 顺序与内容`);
    assert.equal(m.rowsRead(/FROM chat_meta/), 0, `${why} 不整表读`);
    assert.equal(m.rowsRead(/FROM cold_snap/), 1, `${why} 只读快照 1 行`);
  };
  cold("初始");
  w.patchChat("g3", { title: "改" }, 99);
  cold("改资料");
  w.replaceChat({ channel: "new", updated: 100 });
  cold("新群");
  w.dropChat("g5");
  cold("删行");
  // 绕过 ChatStore 改了资料 (旧插件迁移) 的: 快照作废, 下次整表读重算
  raw.exec("UPDATE chat_meta SET body = ? WHERE channel = ?", JSON.stringify({ channel: "g1", title: "外改", updated: 1 }), "g1");
  raw.exec("DELETE FROM cold_snap WHERE k = 'chat_meta'");
  assert.equal(new ChatStore(raw).chat("g1")?.title, "外改");
  new ChatStore(raw).chats(); // 头一次整表读写回
  cold("重算后", raw.exec<{ r: number }>("SELECT MAX(rev) AS r FROM chat_meta").toArray()[0]!.r);
});

test("#1995 群位置: 冷唤醒读快照 1 行; 放群, 改位置, 移出, 删群, 成员变动后换实例与整表一致", () => {
  const raw = memSql();
  const p = new PlaceStore(raw);
  const rooms = new RoomStore(raw);
  for (let i = 0; i < 30; i++) p.place(`c${i}`, `p${i % 3}`, 30 - i);
  p.places(["p0"]); // 算一次写回快照
  const cold = (why: string) => {
    const m = meteredSql(raw);
    const s = new PlaceStore(m.sql);
    m.reset();
    const got = s.places(["p0", "p1", "p2"]);
    const want = tablePlaces(raw).map((r) => ({ channel: r.channel, project: r.project, ...(r.domain ? { domain: r.domain } : {}), ord: r.ord }));
    assert.deepEqual(got, want, `${why} 内容与顺序`);
    assert.equal(m.rowsRead(/FROM chat_place/), 0, `${why} 不整表读`);
    assert.equal(m.rowsRead(/FROM cold_snap/), 1, `${why} 只读快照 1 行`);
  };
  cold("初始");
  for (const [why, act] of [
    ["改位置", () => p.setPlace({ channel: "c4", project: "p2", ord: 0 })],
    ["移出", () => p.unplace("c5")],
    ["删群", () => rooms.dropRoom("c6")],
    ["成员变动", () => rooms.add("c7", "u1", "member")],
  ] as const) {
    act();
    new PlaceStore(raw).places(["p0"]); // 作废后头一次整表读写回
    cold(why);
  }
});
