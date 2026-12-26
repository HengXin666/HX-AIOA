import assert from "node:assert/strict";
import { test } from "node:test";
import type { GithubActivityItem } from "@hx-aioa/protocol";
import { ActivityStore, activitySchema } from "../src/github/activity";
import { memSql } from "./sql";

// #1574: 热力图的推送查询走只含推送的部分索引, 结果与按 ts 扫全部动态再过滤一致

const NOW = Date.parse("2026-12-25T19:00:00Z");
const MIN = 60_000;
const kinds = ["push", "pr", "comment", "review", "issue"] as const;
const item = (i: number): GithubActivityItem => ({ id: `e${i}`, ts: NOW - i * 7 * MIN, kind: kinds[i % kinds.length], repo: "a/b", title: `t${i}`, url: "", ...(i % 5 ? {} : { commits: i % 4 }) });

for (const sfx of ["", "_u1"]) {
  test(`推送查询走部分索引, 结果与整扫过滤一致 (后缀 "${sfx}")`, () => {
    const sql = memSql();
    activitySchema(sql, sfx);
    const store = new ActivityStore(sql, sfx);
    store.add(Array.from({ length: 600 }, (_, i) => item(i)), NOW);
    const since = NOW - 24 * 3600_000;
    const old = sql
      .exec<{ body: string }>(`SELECT body FROM gh_activity${sfx} NOT INDEXED WHERE ts >= ? AND json_extract(body, '$.kind') = 'push'`, since)
      .toArray()
      .map((r) => JSON.parse(r.body) as GithubActivityItem);
    const got = store.pushes(since);
    assert.ok(got.length > 0 && got.every((i) => i.kind === "push"));
    assert.deepEqual([...got].sort((a, b) => a.ts - b.ts), [...old].sort((a, b) => a.ts - b.ts));
    const plan = sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT body FROM gh_activity${sfx} INDEXED BY gh_activity_push${sfx} WHERE ts >= ? AND json_extract(body, '$.kind') = 'push'`, since).toArray();
    assert.match(plan.map((r) => r.detail).join("\n"), new RegExp(`USING INDEX gh_activity_push${sfx}`));
  });
}

test("改过的推送与晚到的推送照样查得到, 改成非推送的不再返回", () => {
  const sql = memSql();
  activitySchema(sql);
  const store = new ActivityStore(sql);
  store.add([item(0), item(5)], NOW);
  store.add([{ ...item(0), commits: 9 }, { ...item(5), kind: "pr" }, { ...item(10), ts: NOW - 3 * 24 * 3600_000 }], NOW);
  const got = store.pushes(NOW - 5 * 24 * 3600_000);
  assert.deepEqual(got.map((i) => [i.id, i.commits]).sort(), [["e0", 9], ["e10", 2]].sort());
});
