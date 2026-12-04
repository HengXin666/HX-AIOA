// 云 Agent 往上翻历史自测: node --import tsx client/web/src/ui/cloudagent/history.check.ts (不进应用包)
import type { CloudMessage } from "@hx-aioa/protocol";
import { addOlder, keepShown, NO_OLDER, seenLatest, withOlder } from "./history";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}
const m = (id: string): CloudMessage => ({ id, role: "assistant", text: id, blocks: [], createdAt: 0 });
const ids = (l: CloudMessage[]) => l.map((x) => x.id);

const o0 = seenLatest(NO_OLDER, { messages: [m("c")] });
eq([o0.items, o0.next, "more" in o0], [[], null, false], "旧云端不给 hasMore: 不能翻");
const o1 = seenLatest(NO_OLDER, { messages: [m("c")], hasMore: true, nextBefore: "x1" });
eq([o1.more, o1.next], [true, "x1"], "最新一页给了游标");
const o2 = addOlder(o1, { messages: [m("a"), m("b")], hasMore: true, nextBefore: "x2" });
eq([ids(o2.items), o2.next], [["a", "b"], "x2"], "更早一页接到前面");
const o2b = seenLatest(o2, { messages: [m("c"), m("d")], hasMore: true, nextBefore: "y" });
eq([ids(o2b.items), o2b.next], [["a", "b"], "x2"], "翻过以后最新一页不改游标");
const o2c = seenLatest(o2b, { messages: [m("d"), m("e")], hasMore: true, nextBefore: "y" });
eq([ids(o2c.items), o2c.next], [["a", "b", "c"], "x2"], "被新消息挤出最新一页的接进更早的, 不断档");
const o3 = addOlder(o2, { messages: [m("z"), m("a")], hasMore: false, nextBefore: null });
eq([ids(o3.items), o3.more], [["z", "a", "b"], false], "去重, 到头");
eq(ids(withOlder(o3.items, [m("b"), m("c")])), ["z", "a", "b", "c"], "显示时与最新一页去重");
eq(ids(withOlder([], [m("c")])), ["c"], "没翻过就是最新一页");

const t = (id: string, at: number, text = id): CloudMessage => ({ id, role: "assistant", text, blocks: [], createdAt: at });
eq(ids(keepShown([t("a", 1), t("b", 2), t("c", 3)], [t("a", 1), t("b", 2)])), ["a", "b", "c"], "上游还没落库的留着");
eq(ids(keepShown([t("hark_x", 3)], [t("a", 1), t("x", 3)])), ["a", "x"], "落库后按 id 去重");
eq(ids(keepShown([t("tmp", 9, "好的")], [t("a", 1), t("y", 4, "好的")])), ["a", "y"], "落库后按正文去重");
eq(ids(keepShown([t("c", 3)], [t("d", 4)])), ["d"], "页里更新的到了, 旧的不留");
const p1 = seenLatest(NO_OLDER, { messages: [t("a", 1), t("b", 2)], hasMore: true, nextBefore: "x" });
const p2 = seenLatest(p1, { messages: [t("b", 2), t("c", 3)], hasMore: true, nextBefore: "y" });
eq([ids(p2.items), p2.next], [["a"], "y"], "没翻过也接住被挤出的");
console.log(`history.check: ${n} 项通过`);
