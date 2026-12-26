import assert from "node:assert/strict";
import { test } from "node:test";
import type { GithubRun } from "@hx-aioa/protocol";
import { GithubStore, emptyMeta, githubSchema } from "../src/github/store";
import { memSql } from "./sql";
import { memKv } from "./github-kv";

// #1471: 仓库摘要只要最新一条 run, 走 (k, at) 索引取 1 行, 不读完全部 run 再排序
const REPO = "o/r";
const RUNS = 30;
const run = (i: number): GithubRun => ({ workflow: "ci", branch: i % 2 ? "main" : "dev", status: "success", url: `https://x/${i}`, at: 1_000 + ((i * 7) % RUNS) });
const plan = (sql: SqlStorage, table: string) =>
  sql
    .exec<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT body FROM ${table} WHERE k = ? ORDER BY at DESC LIMIT 1`, REPO)
    .toArray()
    .map((r) => r.detail)
    .join("; ");

for (const sfx of ["", "_u2"]) {
  test(`最新 run 走索引 (表名后缀 "${sfx}"): 不建临时排序, 结果同 runs()[0], 摘要的 ci 是它`, () => {
    const sql = memSql();
    githubSchema(sql, sfx);
    const store = new GithubStore(sql, memKv().storage, sfx);
    for (let i = 0; i < RUNS; i++) store.putRun(REPO, `r${i}`, run(i));
    const p = plan(sql, `gh_run${sfx}`);
    assert.match(p, new RegExp(`USING INDEX gh_run_k_at${sfx}`), p);
    assert.doesNotMatch(p, /TEMP B-TREE/, p);
    assert.deepEqual(store.latestRun(REPO), store.runs(REPO)[0]);
    assert.equal(store.latestRun(REPO)?.at, 1_000 + RUNS - 1);
    assert.deepEqual(store.summary(emptyMeta(REPO, 0)).ci, store.runs(REPO)[0]);
    assert.equal(store.latestRun("o/none"), undefined);
  });
}
