import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  alertOf,
  badgeOf,
  badgeTotal,
  dividerBefore,
  hasTag,
  isUnread,
  msgPerms,
  newSince,
  openTarget,
  readAfterView,
  retryCid,
  rowPreview,
  seenOf,
  sendExpired,
  sentMentions,
  startsRun,
  unreadState,
  type BadgeMsg,
} from "@hx-aioa/protocol";

// 群聊规则 (#526): 协议纯函数按共享向量 protocol/test-vectors/chat 核, 安卓 Kotlin 移植读同一批
type Args = Record<string, any>;
type Vec = { fn: string; cases: { name: string; in: Args; out: unknown }[] };

const DIR = new URL("../../protocol/test-vectors/chat/", import.meta.url);
const vectors: Vec[] = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(new URL(f, DIR), "utf8")) as Vec);

const RUN: Record<string, (a: Args) => unknown> = {
  isUnread: (a) => isUnread(a.m, a.after),
  seenOf: (a) => seenOf(a.m, a.me),
  unreadState: (a) => unreadState(a.items, a.read, a.more, a.gap),
  newSince: (a) => newSince(a.items, a.seen),
  readAfterView: (a) => readAfterView(a.read, a.onScreen),
  openTarget: (a) => openTarget(a.st, a.focus),
  badgeOf: (a) => badgeOf(a.msgs as BadgeMsg[], { read: a.read, me: a.me, mode: a.mode, alert: (m) => (a.alerting as number[]).includes(m.seq), more: a.more, gap: a.gap }),
  badgeTotal: (a) => badgeTotal(a.badges),
  alertOf: (a) => alertOf(a.m, a.c),
  msgPerms: (a) => msgPerms(a as Parameters<typeof msgPerms>[0]),
  hasTag: (a) => hasTag(a.text, a.tag),
  sentMentions: (a) => sentMentions(a.text, new Map(a.picked)),
  sendExpired: (a) => sendExpired(a.sentAt, a.now),
  retryCid: (a) => retryCid(a.cid),
  startsRun: (a) => startsRun(a.prev, a.cur),
  dividerBefore: (a) => dividerBefore(a.prevTs, a.ts, a.tzMin),
  rowPreview: (a) => rowPreview(a as Parameters<typeof rowPreview>[0]),
};

test("群聊规则向量: 每个协议函数都有一组, 每组都有用例", () => {
  assert.deepEqual(vectors.map((v) => v.fn).sort(), Object.keys(RUN).sort());
  for (const v of vectors) assert.ok(v.cases.length > 0, v.fn);
});

for (const v of vectors) {
  test(`群聊规则向量 ${v.fn}`, () => {
    const run = RUN[v.fn];
    assert.ok(run, `没有 ${v.fn} 的跑法`);
    for (const c of v.cases) assert.deepEqual(run(c.in), c.out, `${v.fn}: ${c.name}`);
  });
}
