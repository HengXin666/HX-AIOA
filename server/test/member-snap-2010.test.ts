import assert from "node:assert/strict";
import { test } from "node:test";
import { ProjectStore } from "../src/projects/store";
import { RoomStore } from "../src/rooms";
import { meteredSql } from "./metered";
import { memSql } from "./sql";

// #2010: 合并后的群成员整份存 cold_snap 一行, 冷实例按群 / 按人 / 全部问都只读这 1 行; 结构写与已读写后换实例照旧一致
const OWNER = () => "u_owner";
test("#2010 群成员: 冷实例只读快照 1 行, 结果同直接合并; 加人, 改身份, 移出, 进出项目, 删号, 已读后一致", () => {
  const raw = memSql();
  const rooms = new RoomStore(raw, OWNER);
  const projects = new ProjectStore(raw, OWNER);
  for (let g = 0; g < 7; g++) for (let u = 0; u < 8; u++) rooms.add(`g${g}`, `u${u}`, u ? "member" : "admin", g * 10 + u);
  projects.place("g6", "j:p", 0);
  projects.joinProject("j:p", "u_px", "member", 999);
  rooms.sharedGroups(); // 算一次写回快照
  const cold = (why: string) => {
    const m = meteredSql(raw);
    const s = new RoomStore(m.sql, OWNER);
    m.reset();
    const want = new RoomStore(raw, OWNER);
    const got = { g: [0, 3, 6].map((g) => s.members(`g${g}`)), u: s.roomsOf("u1"), all: s.sharedGroups() };
    assert.ok(m.rowsRead(/FROM cold_snap/) <= 1, `${why} 只读快照 1 行`);
    assert.equal(m.rowsRead(/room_member|project_member/), 0, `${why} 不合并读`);
    assert.deepEqual(got, { g: [0, 3, 6].map((g) => want.members(`g${g}`)), u: want.roomsOf("u1"), all: want.sharedGroups() }, `${why} 结果同直接合并`);
  };
  cold("初始");
  for (const [why, act] of [
    ["加人", () => rooms.add("g1", "u9", "member", 500)],
    ["改身份", () => rooms.setRole("g2", "u3", "admin")],
    ["移出", () => rooms.remove("g3", "u4")],
    ["进项目", () => projects.joinProject("j:p", "u_py", "member", 1000)],
    ["删号", () => rooms.forget("u5")],
    ["已读", () => rooms.patchPrefs("g0", "u1", { read: 42, pinned: true })],
  ] as const) {
    act();
    new RoomStore(raw, OWNER).sharedGroups(); // 作废后头一次整表合并写回
    cold(why);
  }
  assert.equal(new RoomStore(raw, OWNER).member("g0", "u1")?.prefs.read, 42);
});

test("#2010 续 群成员: 快照没有时只按群问的冷实例也整张合并一次写回, 下一个冷实例只读 1 行", () => {
  const raw = memSql();
  const rooms = new RoomStore(raw, OWNER);
  for (let g = 0; g < 7; g++) for (let u = 0; u < 8; u++) rooms.add(`g${g}`, `u${u}`, "member", g * 10 + u);
  raw.exec("DELETE FROM cold_snap"); // 部署后头一次: 还没有快照
  const a = meteredSql(raw);
  const first = new RoomStore(a.sql, OWNER);
  a.reset();
  assert.equal(first.members("g2").length, 8);
  assert.equal(first.members("g5").length, 8);
  assert.equal(a.rowsRead(/room_member/), 56, "整张合并一次");
  const b = meteredSql(raw);
  const next = new RoomStore(b.sql, OWNER);
  b.reset();
  assert.deepEqual(next.members("g3"), new RoomStore(raw, OWNER).members("g3"));
  assert.equal(b.rowsRead(/room_member/), 0);
  assert.equal(b.rowsRead(/FROM cold_snap/), 1);
});
