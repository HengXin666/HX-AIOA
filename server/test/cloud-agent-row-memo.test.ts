import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudAgentService } from "../src/cloud-agent/service";
import { memSql } from "./sql";

// #1572: 群右栏 (GET /chats/{channel}/ctx) 每次按在读令牌各取一遍接入行 (线上最忙一小时 5,055 行); 改后接入行放内存, 本实例写表就作废
const env = { TOKEN_SECRET: "s3cret" } as never;
const T = "p_memo_gw";
const fetch = (async (url: string) => {
  const k = new URL(url).pathname.replace("/api/v1", "");
  return k === "/health" ? Response.json({ ok: true }) : k === "/workspace" ? Response.json({ ok: true, workspace: {} }) : Response.json({ ok: false }, { status: 404 });
}) as unknown as typeof globalThis.fetch;

function counted() {
  const sql = memSql();
  const n = { rows: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (q.startsWith("SELECT id, name, base, token") && q.includes(T)) n.rows += exec(q, ...b).toArray().length;
    return exec(q, ...b);
  }) as SqlStorage["exec"];
  return { sql, n };
}

test("接入行放内存: 同一实例反复取只读一次, 改名与开关提醒后立刻读到新值, 删了就找不到", async () => {
  const { sql, n } = counted();
  const s = new CloudAgentService(env, sql, T, fetch, "p_memo_sent", "p_memo_dl", "u1");
  const g = await s.add({ name: "VPS", base: "https://cloud.example.com", token: "t_1" }, 1);
  const g2 = await s.add({ name: "家里", base: "https://home.example.com", token: "t_2" }, 2);
  // 冷实例 (同一张表新开一个服务): 群右栏刷 30 次, 每次两条在读令牌各问一遍
  const cold = new CloudAgentService(env, sql, T, fetch, "p_memo_sent", "p_memo_dl", "u1");
  n.rows = 0;
  for (let i = 0; i < 30; i++) for (const id of [g.id, g2.id]) assert.equal(cold.notifyState(id).enabled, false);
  console.log(`30 次右栏 × 2 条接入: 改前 60 行, 改后 ${n.rows} 行`);
  assert.equal(n.rows, 2);
  // 返回值改了不污染内存
  assert.equal((await cold.list()).map((x) => x.name).join(","), "VPS,家里");
  cold.rename(g.id, "办公室");
  assert.equal((await cold.list()).find((x) => x.id === g.id)?.name, "办公室");
  assert.equal(cold.runEvents(g.id), false);
  assert.equal(cold.remove(g2.id), true);
  assert.throws(() => cold.notifyState(g2.id));
  assert.equal((await cold.list()).length, 1);
  // 别的账号的实例看不到这条
  assert.throws(() => new CloudAgentService(env, sql, T, fetch, "p_memo_sent", "p_memo_dl", "u2").notifyState(g.id));
});
