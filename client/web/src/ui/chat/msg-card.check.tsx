// 回合卡自测 (#687, 切点 ui.message.card): node --import tsx client/web/src/ui/chat/msg-card.check.tsx; 带 face 的画成回合块 (细节见 run-block.check.tsx), 附件与补充按样例顺序画
import type { MsgCard } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import TURNS from "../../../../../protocol/fixtures/msg-card/turns.json";

// MsgCard 经 FileView 引到读本机存储的模块, 先垫一个内存版
const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
// 下面先按 QQ 排法核, 再切到时间线排法核同一个回合块
kv.set("aioa.appearance", JSON.stringify({ chat: "qq" }));
const { MsgCardView } = await import("./MsgCard");
const { appearance } = await import("../../core/appearance");

const FX = TURNS as unknown as { name: string; card: MsgCard }[];
let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const html = (name: string) => renderToStaticMarkup(<MsgCardView card={FX.find((x) => x.name === name)!.card} />);
const order = (h: string, words: string[]) => words.every((w, i) => i === 0 || h.indexOf(words[i - 1]!) < h.indexOf(w));

const going = html("going");
ok(going.includes('data-slot="run-block"') && !going.includes('data-slot="card"') && !going.includes("turn-tail"), "带 face 的画成回合块 (切点 ui.chat.turn.run), 没有旧卡尾");
ok(going.includes('data-phase="going"') && going.includes('data-slot="run-live"'), "进行中: 正在… 一行写上游此刻在做什么");
ok(!going.includes("执行记录") && !renderToStaticMarkup(<MsgCardView card={FX[0]!.card} />).includes("执行记录"), "执行记录已去掉 (#1835)");
const convCard = { ...FX[1]!.card, face: { ...FX[1]!.card.face!, conv: { grant: "ctx_1", gateway: "gw", accountId: "acc", projectId: "p1" } } };
const conv = renderToStaticMarkup(<MsgCardView card={convCard} channel="g1" seq={7} />);
ok(conv.includes("data-turn-conv") && conv.includes("看对话"), "盖了会话的桥接卡, 回合块末尾有 看对话 (#2120 一)");
ok(!renderToStaticMarkup(<MsgCardView card={convCard} />).includes("data-turn-conv") && !renderToStaticMarkup(<MsgCardView card={FX[1]!.card} channel="g1" />).includes("data-turn-conv"), "没盖会话 (CLI 直发, 旧卡) 或不在群里的不出 看对话");
const tailed = renderToStaticMarkup(<MsgCardView card={{ ...FX[2]!.card, tail: [{ at: 1, text: "已告诉 派活助手: 已完成", tone: "success" }] }} />);
ok(tailed.includes('data-slot="run-notes"') && tailed.includes("已告诉 派活助手: 已完成"), "并进来的通知是回合块里的小字, 不再套框 (#1835)");
ok(order(going, ['data-kit="album"', "群晖 DSM 7 桌面", "飞牛 fnOS 桌面"]), "两张带说明的图聚成一组宫格");
ok(going.includes("正在取"), "还在取的图是宫格里转圈的一格");
const done = html("done");
ok(done.includes('data-phase="done"') && !done.includes('data-slot="run-live"') && done.includes('data-slot="run-summary"'), "完成后没有正在… 一行, 过程收成一行");
ok(order(done, ["群晖 DSM 7 桌面", "飞牛 fnOS 桌面", "Unraid 7 首页", "NAS 首页调研.pdf"]), "完成后附件照常在答案下面");
ok((done.match(/<figure/g) ?? []).length === 4 && !done.includes(">+"), "四张图一组 2x2, 没有 +N");
ok(done.includes("下载 NAS 首页调研.pdf"), "文件卡带下载键");
const error = html("error");
ok(error.includes('data-phase="error"') && error.includes("网关断开") && error.includes("没取到"), "出错: 提示是过程里的一块, 没取到的附件写明");
ok(!error.includes('data-kit="album"') && error.includes("群晖 DSM 7 桌面"), "单张图不成宫格, 说明写在下面");
const six = { state: "done", parts: [{ type: "media", media: Array.from({ length: 6 }, (_, i) => ({ kind: "image", name: `p${i}.png`, id: `p${i}` })) }], face: FX[1]!.card.face } as MsgCard;
const more = renderToStaticMarkup(<MsgCardView card={six} />);
ok((more.match(/<figure/g) ?? []).length === 4 && more.includes("+2"), "六张图只画 4 格, 第 4 格 +2");
const old = renderToStaticMarkup(<MsgCardView card={{ state: "done", parts: [{ type: "markdown", text: "好" }] }} />);
ok(!old.includes('data-slot="run-block"') && old.includes("好"), "旧卡 (#685) 没有 face 照旧画");
ok(!html("done").includes("inset-y-0 left-0 w-1"), "QQ 排法回合块没有侧色条 (#808)");
appearance.set({ chat: "multica" });
ok(!html("done").includes("inset-y-0 left-0 w-1") && html("done").includes('data-slot="run-summary"'), "时间线排法同一个回合块, 同样收起");
ok(html("going").includes('data-slot="run-live"'), "时间线排法进行中一行照样在");
appearance.set({ chat: "qq" });
const withIns = renderToStaticMarkup(<MsgCardView card={{ ...FX[0]!.card, parts: [{ type: "markdown", text: "收到, 开始改", at: 2 }, { type: "note", tone: "info", text: "记得用最新主线", ins: 9, by: "HX", at: 3 }, { type: "markdown", text: "好, 切到最新主线", at: 4 }] }} />);
ok((withIns.match(/data-slot="turn-insert"/g) ?? []).length === 1 && />HX<\/span><span>补充</.test(withIns) && withIns.includes("记得用最新主线") && /data-mine=""[^>]*aioa-msg-bubble/.test(withIns), "补充按位置插进回合块, 靠右画成自己的气泡 (#827)");
ok(order(withIns, ["收到, 开始改", "记得用最新主线"]), "补充按插入位置排");
const withFace = renderToStaticMarkup(<MsgCardView card={{ ...FX[1]!.card, parts: [{ type: "note", tone: "info", text: "再加一条", ins: 9, by: "HX", uid: "u1", at: 3 }] }} />);
ok(/data-slot="turn-insert-avatar"/.test(withFace) && withFace.indexOf("再加一条") < withFace.indexOf("turn-insert-avatar"), "补充气泡带补充人头像, 收起后也露出 (#29821)");
console.log(`msg-card.check: ${n} 项通过`);
