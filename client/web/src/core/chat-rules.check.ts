// 群聊规则向量 (#527): Web 经自己用的入口 (core/unread, core/badge, msg-perms, quote-mention, chat-view) 跑 P1 向量 protocol/test-vectors/chat,
// 与服务端 server/test/chat-rules.test.ts, 安卓移植读同一批: node --import tsx client/web/src/core/chat-rules.check.ts (不进应用包)
import { alertOf, badgeTotal, dividerBefore, hasTag, openTarget, readAfterView, retryCid, rowPreview, sendExpired, type ChatMeta, type NotifyMode } from "@hx-aioa/protocol";
import { msgPerms } from "../ui/chat/msg-perms";
import { sentMentions } from "../ui/chat/quote-mention";
import { startsRun } from "../ui/chat-view/model";
import { newSince } from "../ui/chat-view/unread";
import { badgeFor } from "./badge";
import type { Message } from "./chats";
import { isUnread, seenOf, unreadState } from "./unread";

// 应用的 tsconfig 不带 node 类型: 按名字动态取 (同 gh-direct.check.ts)
const FS: string = "node:fs";
const UTIL: string = "node:util";
const { readdirSync, readFileSync } = (await import(FS)) as { readdirSync: (u: URL) => string[]; readFileSync: (u: URL, enc: "utf8") => string };
const { isDeepStrictEqual } = (await import(UTIL)) as { isDeepStrictEqual: (a: unknown, b: unknown) => boolean };

type Args = Record<string, any>;
type Vec = { fn: string; cases: { name: string; in: Args; out: unknown }[] };

const DIR = new URL("../../../../protocol/test-vectors/chat/", import.meta.url);
const vectors: Vec[] = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(new URL(f, DIR), "utf8")) as Vec);

// 角标走 chats.badge 同一条路: 条数与准不准按线程的 unreadState, @ 我 / 提醒 / 免打扰按 badgeFor
function badge(a: Args) {
  const msgs = a.msgs as Message[];
  const st = unreadState(msgs.map((m) => seenOf(m, a.me)), a.read, a.more ?? false, a.gap);
  const c: ChatMeta = { channel: "g", updated: 0, read: a.read };
  const rule = { modeOf: (): NotifyMode => a.mode, alerts: (_: string, m: Message) => (a.alerting as number[]).includes(m.seq) };
  return badgeFor(c, msgs, rule, a.me, { n: st.count, exact: st.exact });
}

const RUN: Record<string, (a: Args) => unknown> = {
  isUnread: (a) => isUnread(a.m, a.after),
  seenOf: (a) => seenOf(a.m, a.me),
  unreadState: (a) => unreadState(a.items, a.read, a.more, a.gap),
  newSince: (a) => newSince(a.items, a.seen),
  readAfterView: (a) => readAfterView(a.read, a.onScreen),
  openTarget: (a) => openTarget(a.st, a.focus),
  badgeOf: badge,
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

let n = 0;
const fns = vectors.map((v) => v.fn).sort();
if (!isDeepStrictEqual(fns, Object.keys(RUN).sort())) throw new Error(`失败: 向量与跑法对不上 ${fns.join(",")}`);
for (const v of vectors) {
  for (const c of v.cases) {
    n++;
    const got = RUN[v.fn]!(c.in);
    if (!isDeepStrictEqual(got, c.out)) throw new Error(`失败: ${v.fn}: ${c.name}\n  期望 ${JSON.stringify(c.out)}\n  得到 ${JSON.stringify(got)}`);
  }
}
console.log(`chat-rules.check: ${vectors.length} 组 ${n} 条向量通过`);
