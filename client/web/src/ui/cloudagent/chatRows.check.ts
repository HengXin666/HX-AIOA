// 云 Agent 对话接群聊视图的适配自测: node --import tsx client/web/src/ui/cloudagent/chatRows.check.ts (不进应用包)
import type { CloudMessage } from "@hx-aioa/protocol";
import { GROUP_GAP_MS, startsRun } from "../chat-view/model";
import { quoteLabel, splitQuote, toRows, withQuote } from "./chatRows";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}

// 分组规则与群聊一致
eq(startsRun(undefined, { sender: "a", ts: 0 }), true, "第一条起头");
eq(startsRun({ sender: "a", ts: 0 }, { sender: "a", ts: GROUP_GAP_MS }), false, "5 分钟内连发不起头");
eq(startsRun({ sender: "a", ts: 0 }, { sender: "a", ts: GROUP_GAP_MS + 1 }), true, "隔 5 分钟以上起头");
eq(startsRun({ sender: "a", ts: 0 }, { sender: "b", ts: 1 }), true, "换人起头");
eq(startsRun({ sender: "a", ts: 0, broken: true }, { sender: "a", ts: 1 }), true, "墓碑后起头");
eq(startsRun({ sender: "a", ts: 0 }, { sender: "a", ts: 1, card: true }), true, "回合卡起头");
eq(startsRun({ sender: "a", ts: 0, card: true }, { sender: "a", ts: 1 }), true, "回合卡后面一条起头");

// 引用降级 (与安卓同一格式): "> " + 前 80 字 (合并成一行, 不切表情, 无省略号) + 空行 + 正文
const q = { who: "主力号", text: "\n第一行\n  第二行\t末尾 " };
eq(quoteLabel(q), "主力号: 第一行 第二行 末尾", "引用条: 名字 + 合并成一行的引文");
const sent = withQuote(q, "那就这样改");
eq(sent, "> 第一行 第二行 末尾\n\n那就这样改", "正文格式");
eq(splitQuote(sent), { quote: "第一行 第二行 末尾", body: "那就这样改" }, "拆回引文");
eq(withQuote(null, "x"), "x", "没有引用原样");
eq(withQuote({ who: "a", text: "  \n " }, "x"), "x", "引文为空不拼");
const long = withQuote({ who: "a", text: "字".repeat(100) }, "b");
eq(long, `> ${"字".repeat(80)}\n\nb`, "截到 80 字, 不加省略号");
const emo = withQuote({ who: "a", text: `${"x".repeat(79)}👨‍👩‍👧更多` }, "b");
eq(emo, `> ${"x".repeat(79)}👨‍👩‍👧\n\nb`, "第 80 字是组合表情时整个保留, 不切断");
eq(splitQuote("> \n\n正文"), { body: "> \n\n正文" }, "空引文不拆");

const T = 1_000_000;
const msg = (id: string, role: "user" | "assistant", text: string, at: number, extra: Partial<CloudMessage> = {}): CloudMessage => ({ id, role, text, blocks: [], createdAt: T + at, ...extra });
const rows = toRows(
  [
    msg("u1", "user", sent, 0),
    msg("a1", "assistant", "好的", 1000),
    msg("a2", "assistant", "", 2000),
    msg("a3", "assistant", "[图片] x.png", 3000, { media: [{ kind: "image", name: "x.png", url: "https://x/x.png" }] }),
    msg("a4", "assistant", "过了很久", 3000 + GROUP_GAP_MS + 1),
    msg("w", "assistant", "逐字中", 3000 + GROUP_GAP_MS + 2, { blocks: [{ type: "tool", name: "read_file", status: "running" }] }),
  ],
  "w",
);
eq(
  rows.map((r) => [r.id, r.mine, r.head, r.temp]),
  [
    ["u1", true, true, false],
    ["a1", false, true, false],
    ["a3", false, false, false],
    ["a4", false, true, false],
    ["w", false, false, true],
  ],
  "行: 空消息不画, 换人与隔 5 分钟起头, 临时气泡标出",
);
eq([rows[0]!.quote, rows[0]!.text, rows[0]!.blocks.length], ["第一行 第二行 末尾", "那就这样改", 0], "用户消息: 引文拆出, 正文纯文本");
eq(rows[1]!.blocks, [{ type: "markdown", text: "好的" }], "Agent 只有 text 时按 markdown 画");
eq([rows[2]!.blocks.length, rows[2]!.media.length], [0, 1], "只有附件时不画摘要正文");

console.log(`chatRows: ${n} 项通过`);
