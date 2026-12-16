// 信息流反馈的纯逻辑 (#678) 自测: node --import tsx src/core/feed-signals.check.ts (不进应用包)
import { feedInTab, legacyEmpty, legacyUpload, restoreOf, shownStatus } from "./feed-signals-model";

function same(a: unknown, b: unknown, what: string): void {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}
const none = () => ({});
{
  const r = legacyUpload({ used: ["a"], star: ["a", "b", "x"], dead: ["c"] }, "g", ["a", "b", "c"], none);
  same(r.patches, [
    { group: "g", item: "a", state: "used" },
    { group: "g", item: "b", state: "fav" },
    { group: "g", item: "c", state: "dead" },
  ], "旧标记只留一个, 用过 > 收藏 > 失效");
  same(r.rest, { star: ["x"] }, "别的群的留在本机");
  same(legacyEmpty(r.rest), false, "还有剩");
}
{
  const r = legacyUpload({ star: ["a"] }, "g", ["a"], () => ({ state: "used" }));
  same(r.patches, [], "服务端已有状态不覆盖");
  same(legacyEmpty(r.rest), true, "搬过的不管写没写都从本机删掉");
}
same(restoreOf({ state: "fav", openedAt: 1 }), { state: "fav", label: null, note: null, rel: null }, "撤销不动打开记录");
same(restoreOf({ label: "noise", note: "广告" }), { state: null, label: "noise", note: "广告", rel: null }, "撤销带回理由");
same(restoreOf({ rel: "wrong" }), { state: null, label: null, note: null, rel: "wrong" }, "撤销带回关联错了 (#732)");
same(shownStatus("ok", { state: "dead" }), "dead", "我标的失效优先");
same(shownStatus("ok", { state: "fav" }), "ok", "其它用推送方的");
same(feedInTab("all", false, { label: "noise" }), false, "噪音从全部移走");
same(feedInTab("today", true, { label: "noise" }), false, "噪音从今天移走");
same(feedInTab("today", true, { label: "noise" }, true), true, "淡出时还在");
same(feedInTab("noise", false, { label: "noise" }), true, "噪音页能找到");
same(feedInTab("noise", true, { label: "useful" }), false, "噪音页只有噪音");
same(feedInTab("fav", false, { state: "fav", label: "noise" }), true, "收藏页按标记");
same(feedInTab("today", false, {}), false, "今天只看今天的");
console.log("feed-signals.check: 通过");
