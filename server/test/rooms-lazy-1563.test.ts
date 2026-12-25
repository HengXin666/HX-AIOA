import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project } from "@hx-aioa/protocol";
import { ProjectStore } from "../src/projects/store";
import { RoomStore } from "../src/rooms";
import { memSql } from "./sql";

// #1563: 冷实例头一次问某个群或某个人的成员, 原来整表合并 (直接成员 + 经项目进群的人, 线上每次约 89 行, 换实例就重读);
// 改后按群 / 按人合并读那几行, 结果与整表一致; 已读等 prefs 改了两份都跟上; 结构写入后重读
const OWNER = "u_owner";
const ROOMS = 30;
const A_IN = [0, 3, 10, 20];
const room = (i: number) => String(2001 + i);
const proj = (id: string): Project => ({ id, workspace: "w", name: id, access: "workspace", status: "active", createdBy: OWNER, created: 1, ord: 0 });

function counted(sql = memSql()) {
  const n = { rows: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (/MAX\(role = 'admin'\)/.test(q)) n.rows += exec(q, ...b).toArray().length;
    return exec(q, ...b);
  }) as SqlStorage["exec"];
  return { sql, n };
}

function seed(sql: SqlStorage) {
  const projects = new ProjectStore(sql, () => OWNER);
  projects.ensureWorkspace({ id: "w", name: "w", createProject: "anyone", builtin: false, ord: 1 });
  projects.ensureProject(proj("p1"));
  projects.joinProject("p1", "u_p", "member");
  const rooms = new RoomStore(sql, () => OWNER);
  for (let i = 0; i < ROOMS; i++) {
    if (A_IN.includes(i)) rooms.add(room(i), "u_a", "member", 1000 + i);
    rooms.add(room(i), `u_${i}`, i % 2 ? "admin" : "member", 2000 + i);
    if (i < 5) projects.place(room(i), "p1", i);
  }
  return projects;
}

test("成员按群 / 按人懒读: 冷实例只读要的那几行, 结果与整表一致, prefs 与结构写入都跟上", () => {
  const { sql, n } = counted();
  seed(sql);
  const full = new RoomStore(sql, () => OWNER);
  const want = (r: RoomStore) => [r.members(room(3)), r.member(room(3), "u_a"), r.roomsOf("u_a").length, r.roomsOf("u_p").map((m) => m.grp), r.shared(room(29)), r.count(room(1)), r.shared("9999")];
  // 改前口径: 整表合并一次 (把整表读进来再筛)
  n.rows = 0;
  full.sharedGroups();
  const allRows = n.rows;
  const expect = want(full);
  // 冷实例只问一个群里的一个人 (回调, 发消息判权限的常见形状)
  n.rows = 0;
  assert.deepEqual(new RoomStore(sql, () => OWNER).member(room(7), "u_7"), full.member(room(7), "u_7"));
  const one = n.rows;
  assert.ok(one * 5 <= allRows, `问一个群读 ${one} 行`);
  // 冷实例: 按键读
  const cold = new RoomStore(sql, () => OWNER);
  n.rows = 0;
  const got = want(cold);
  console.log(`${ROOMS} 群成员表: 整表合并读 ${allRows} 行; 冷实例问一个群 ${one} 行, 问 4 个群 2 个人 ${n.rows} 行`);
  assert.deepEqual(got, expect);
  assert.ok(n.rows < allRows, `按键读 ${n.rows} 行`);
  // 同一结构版本内再问不读
  n.rows = 0;
  want(cold);
  assert.equal(n.rows, 0);
  // 已读写入: 按群与按人两份都跟上
  cold.patchPrefs(room(3), "u_a", { read: 99 });
  assert.equal(cold.member(room(3), "u_a")?.prefs.read, 99);
  assert.equal(cold.roomsOf("u_a").find((m) => m.grp === room(3))?.prefs.read, 99);
  assert.equal(new RoomStore(sql, () => OWNER).member(room(3), "u_a")?.prefs.read, 99);
  // 结构写入后重读
  cold.remove(room(3), "u_a");
  assert.equal(cold.member(room(3), "u_a"), null);
  assert.equal(cold.roomsOf("u_a").length, A_IN.length - 1);
});
