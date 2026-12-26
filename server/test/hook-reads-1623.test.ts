import assert from "node:assert/strict";
import { test } from "node:test";
import { HXOA_KIND_ADMIN } from "@hx-aioa/protocol";
import { ProjectStore } from "../src/projects/store";
import { projectTables } from "../src/projects/schema";
import { HxoaService, setupHxoa } from "../src/hxoa/service";
import { HT } from "../src/hxoa/tables";
import { schemaVer, settleSchema } from "../src/schema-ver";
import { memSql } from "./sql";

// #1623: 云 Agent 每条回调都按账号读接入行与项目成员; 改前 (main 6a84335) 同一实例每次 conns() 1 行读 / 次, projectRoles 每次读一遍
const BEFORE = { connsPer: 1, rolesPer: 1 };

function lab() {
  const sql = memSql();
  const reads: string[] = [];
  const counted = new Proxy(sql, {
    get(t, p) {
      if (p === "exec")
        return (q: string, ...b: SqlStorageValue[]) => {
          const cur = t.exec(q, ...b);
          if (/^\s*SELECT\b/i.test(q) && !/schema_ver|pragma_table_info|sqlite_master/.test(q)) reads.push(q);
          return cur;
        };
      return Reflect.get(t, p, t) as unknown;
    },
  });
  const storage = schemaVer({ sql: counted, transactionSync: <T>(fn: () => T) => fn() } as unknown as DurableObjectStorage, "d1", true);
  projectTables(storage.sql);
  setupHxoa(storage.sql, "u1");
  settleSchema(storage);
  return { sql: storage.sql, reads, n: (re: RegExp) => reads.filter((q) => re.test(q)).length };
}

const CONN = /hxoa_conn WHERE (u|id) = \?/;
const ROLE = /FROM project_member WHERE member = \?/;

test("接入行: 同一实例第二次起不读库; 接入改动立刻读到新值", () => {
  const l = lab();
  l.sql.exec(`INSERT INTO ${HT.conn} (id, name, base, token, at, kind, u) VALUES ('c1', 'A', 'https://a', 'x', 1, ?, 'u1')`, HXOA_KIND_ADMIN);
  const svc = new HxoaService({} as never, l.sql, "u1");
  const before = l.n(CONN);
  for (let i = 0; i < 5; i++) assert.equal(svc.conns().length, 1);
  assert.equal(l.n(CONN) - before, 1, `5 次回调改前 ${5 * BEFORE.connsPer} 行`);
  l.sql.exec(`UPDATE ${HT.conn} SET down_at = 9 WHERE id = 'c1'`);
  assert.equal(svc.conns()[0]?.down?.since, 9, "改了立刻读到");
  assert.equal(svc.bases()[0]?.base, "https://a");
  l.sql.exec(`INSERT INTO ${HT.conn} (id, name, base, token, at, kind, u) VALUES ('c2', 'B', 'https://b', 'x', 2, ?, 'u1')`, HXOA_KIND_ADMIN);
  assert.deepEqual(svc.conns().map((c) => c.id), ["c1", "c2"]);
  assert.equal(new HxoaService({} as never, l.sql, "u2").conns().length, 0, "按账号分开");
});

test("项目成员: 同一实例第二次起不读库; 设成员后立刻读到新身份", () => {
  const l = lab();
  const ps = new ProjectStore(l.sql, () => "u1");
  l.sql.exec("INSERT INTO project_member (project, member, role, joined) VALUES ('p1', 'u2', 'member', 1)");
  const before = l.n(ROLE);
  for (let i = 0; i < 5; i++) assert.equal(ps.projectRoles("u2").get("p1"), "member");
  assert.equal(l.n(ROLE) - before, 1, `5 次回调改前 ${5 * BEFORE.rolesPer} 次`);
  ps.setProjectMember("p1", "u2", "admin");
  assert.equal(ps.projectRoles("u2").get("p1"), "admin");
  l.sql.exec("DELETE FROM project_member WHERE member = 'u2'");
  assert.equal(ps.projectRoles("u2").size, 0);
});
