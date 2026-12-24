import { topicCardKey, topicEndKey, type Envelope, type Topic } from "@hx-aioa/protocol";
import { anchorAt, anchorStep, streamLasts, streamPage, editValueText, linkKindOf, linkLabel, mentionsAgent, pickFrom, picked, streamPos, takenSeqs, titleFrom, topicEditLine, topicFace, topicFilter, topicKind, topicStream, withRepo } from "./topic-model";

// 议题 (#832): 群流排法, 卡上文案, 开成议题的起点与勾选
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
type Msg = Exclude<Envelope, { kind: "metric" }>;
const msg = (seq: number, extra: Partial<Msg> = {}): Msg => ({ id: `e${seq}`, seq, ts: seq * 1000, kind: "event", priority: "happening", channel: "g", source: { id: "user:a", name: "林" }, data: { title: `m${seq}`, severity: "info" }, ...extra }) as Msg;
const topic = (p: Partial<Topic> = {}): Topic => ({ id: 3, room: "g", title: "登录页白屏", status: "open", card: { goal: "修掉白屏", refs: [] }, links: [], by: "u1", at: 0, last: 0, count: 2, collected: [2, 4], ...p });
const card = (seq: number, t: Topic) => msg(seq, { id: "card3", dedupeKey: topicCardKey(t.id), data: { title: "议题", severity: "info", topic: t } });
const end = (seq: number, t: Topic) => msg(seq, { id: "end3", dedupeKey: topicEndKey(t.id), data: { title: "议题已结", severity: "info", topic: t } });

// 主流严格按时间 (#904): 卡每次改动换新 seq, 就在最新那次的位置; 结论消息按自己的 seq
const t = topic();
same(streamPos(card(9, t)), 9, "议题卡按自己的 seq 排, 不钉根 seq");
same(streamPos(end(10, t)), 10, "结论消息按自己的 seq");
same(streamPos(msg(5, { deleted: { mode: "recall", seq: 4 } } as Partial<Msg>)), 4, "撤回的按原 seq");

// 议题内消息不出; 收进议题的折进卡; 卡不在本地时收进的照常显示
const items = [msg(1), msg(2), msg(4), msg(5, { topic: 3 }), msg(6), card(9, t), end(10, { ...t, status: "done" })].sort((a, b) => streamPos(a) - streamPos(b));
const rows = topicStream(items);
same(rows.map((r) => r.m.seq), [1, 6, 9, 10], "群流只剩闲聊, 卡与结论, 按 seq");
same(rows[2]!.folded.map((m) => m.seq), [2, 4], "收进的两条折进卡");
same(rows.map((r) => r.m.seq), [...rows.map((r) => r.m.seq)].sort((a, b) => a - b), "不变量: 群流画出的行严格按 seq");
same(topicStream([msg(2), msg(4)]).map((r) => r.m.seq), [2, 4], "卡不在本地时不藏");
same([...takenSeqs(items)], [2, 4], "已被收走的 seq");

// 已结只留一张卡 (#1086): 卡结单时换到最新 seq 并带结论, 结论消息不再单出一行; 历史已结 (结论在前, 卡在后) 同样一张; 卡不在本地时结论照常
const done = { ...t, status: "done" as const, card: { ...t.card, conclusion: "SW 缓存" } };
const closedRows = topicStream([msg(1), end(10, done), card(11, done)]);
same(closedRows.map((r) => [r.m.seq, topicKind(r.m)]), [[1, null], [11, "card"]], "已结: 群流只剩卡");
same(closedRows[1]!.folded.length, 0, "收进的消息不在本地时不折");
same(topicStream([msg(1), end(10, done)]).map((r) => r.m.seq), [1, 10], "卡不在本地: 结论消息照常");
same(topicStream([end(10, done), card(11, { ...t, card: { ...t.card } })]).map((r) => r.m.seq), [10, 11], "改回进行中: 上次的结论还在");

// 起点与勾选: 服务端默认 anchor 5, seqs [5, 7] (6 是闲聊被去掉); 往前拖到 3, 新纳入的 3, 4 默认选中
const cands = [1, 3, 4, 5, 6, 7];
const p = pickFrom(cands, 5, [5, 7]);
same(picked(cands, p), [5, 7], "服务端默认勾选");
same(picked(cands, { ...p, anchor: 3 }), [3, 4, 5, 7], "起点往前拖, 新纳入的默认选中, 去掉的仍去掉");
same(picked(cands, { ...p, anchor: 7 }), [7], "起点往后拖");
same(anchorAt([[1, 0], [3, 50], [4, 100]], 60), 3, "拖到离得最近的一条");
same(anchorStep(cands, 5, -1), 4, "键盘上移一条");
same(anchorStep(cands, 7, 1), 7, "到底不动");

// 开关只在 @Agent 时出
same(mentionsAgent(["u2"]), false, "只 @ 人不出开关");
same(mentionsAgent(["u2", "ctx:k1"]), true, "@ 外接 Agent 出开关");
same(mentionsAgent(["agent:k1"]), true, "@ 定时巡群出开关");

// 标题预填: 首行去掉开头的 @名字
same(titleFrom("@小明的助手 查一下为什么白屏\n第二行", ["@小明的助手"]), "查一下为什么白屏", "去掉 @ 取首行");
same(titleFrom("\n\n  登录页白屏  "), "登录页白屏", "跳过空行");

// 关联
same(linkKindOf("https://github.com/HengXin666/HX-AIOA/issues/831"), "issue", "认 issue");
same(linkKindOf("https://github.com/HengXin666/HX-AIOA/pull/812"), "pr", "认 PR");
same(linkLabel({ kind: "issue", url: "https://github.com/x/y/issues/831", title: "登录页白屏" }), "issue #831 登录页白屏", "issue 短名");
same(linkLabel({ kind: "req", url: "https://docs.example.com/req/42" }), "需求单 docs.example.com/req/42", "需求单短名");
same(withRepo([], "https://github.com/x/y").length, 1, "群 Git 项目自动带上");
same(withRepo([{ kind: "url", url: "https://github.com/x/y" }], "https://github.com/x/y").length, 1, "不重复带");

// 卡上文案与筛选
same(topicFace(topic({ card: { goal: "修掉白屏", now: "已定位", refs: [] } }), "card"), { lines: [{ label: "目标", text: "修掉白屏" }, { label: "现在", text: "已定位" }], go: "进入议题" }, "进行中的卡");
same(topicFace(topic({ status: "done", card: { goal: "g", conclusion: "改好了", refs: [] } }), "end").lines, [{ label: "结论", text: "改好了" }], "结论卡");
same(topicFace(topic({ status: "done", card: { goal: "g", now: "n", conclusion: "改好了", refs: [] } }), "card"), { lines: [{ label: "结论", text: "改好了" }], go: "看过程" }, "已结的卡同结论卡 (#1086)");
const list = [topic({ id: 1 }), topic({ id: 2, status: "done" }), topic({ id: 4, status: "dropped" })];
same(topicFilter(list, "open").map((x) => x.id), [1], "进行中");
same(topicFilter(list, "closed").map((x) => x.id), [2, 4], "已结含放弃");
same(topicFilter(list, "all").map((x) => x.id), [1, 2, 4], "全部按服务端顺序");

// 改卡留痕
same(topicEditLine({ id: 1, topic: 3, by: "ctx:k1", name: "小明的助手", at: 0, field: "now", before: null, after: "已定位" }), "小明的助手 更新了议题卡: 现在", "留痕一行");
same(topicEditLine({ id: 2, topic: 3, by: "u1", name: "HX", at: 0, field: "now", before: "已定位", after: null, reverted: 1 }), "HX 回退了议题卡: 现在", "回退一行");
same(editValueText("status", "done"), "已结", "状态写中文");
same(editValueText("now", null), "无", "空写无");

// 群流翻页 (#17869): 服务端 stream=1 只回群流, 一页 20 条全能显示; 到头看服务端条数, 游标按这页最早一条
const raw = Array.from({ length: 20 }, (_, i) => msg(200 + i * 7));
const pg = streamPage(raw, 20, () => true);
same([pg.shown.length, pg.more, pg.cursor], [20, true, 200], "满页 20 条全显示: 还有更早的, 下一页从这页最早一条往前");
same(streamPage(raw.slice(0, 12), 20, () => true).more, false, "不满一页才是到头");
const dropped = streamPage(raw, 20, (m) => m.seq !== 200);
same([dropped.shown.length, dropped.more, dropped.cursor], [19, true, 200], "本机删掉的滤掉, 不影响到没到头, 游标仍是服务端最早一条 (不漏)");
console.log("topic-model.check: 通过");

// 总览预览 (#17940): 每群最后一条只认群流里看得到的, 议题内的 (含旧缓存) 丢掉
same(Object.keys(streamLasts({ g: msg(7, { topic: 3 }), h: msg(8), k: undefined })), ["h"], "议题内消息与空项不当预览");
