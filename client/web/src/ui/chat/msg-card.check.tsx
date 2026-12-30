// 回合卡自测 (#687, 切点 ui.message.card): node --import tsx client/web/src/ui/chat/msg-card.check.tsx; 只读服务端算好的字段, 部件按样例顺序画
import type { MsgCard } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import TURNS from "../../../../../protocol/fixtures/msg-card/turns.json";

// MsgCard 经 FileView 引到读本机存储的模块, 先垫一个内存版
const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
// 下面先按 QQ 排法核全部摊开的样子, 末尾再切回默认的 Multica 排法核过程收起
kv.set("aioa.appearance", JSON.stringify({ chat: "qq" }));
const { MsgCardView, turnFoldSummary } = await import("./MsgCard");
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
ok(going.includes('data-slot="turn-card"') && !going.includes('data-slot="card"'), "带 face 的画成桥接回合, 不套 Agent 卡 (#15364)");
const says = (h: string) => (h.match(/data-slot="turn-say"/g) ?? []).length;
const mdN = (name: string) => FX.find((x) => x.name === name)!.card.parts.filter((p) => p.type === "markdown").length;
ok(says(going) === mdN("going") && !going.includes("aioa-msg-bubble"), "Agent 每段话直接是正文 (气泡由消息行套, 同别的发言, #15364)");
ok(going.includes("工作中") && going.includes("正在执行 generate_image"), "进行中: 状态词与流光一行写上游此刻在做什么 (#712)");
ok(order(going, ['data-slot="turn-tail"', 'data-slot="turn-meta"', "工作中", 'data-slot="turn-live"']), "卡尾一块首行: 状态词 · 此刻在做什么 · 时间 (#1835)");
ok(!going.includes("执行记录") && !renderToStaticMarkup(<MsgCardView card={FX[0]!.card} />).includes("执行记录"), "执行记录已去掉 (#1835)");
const convCard = { ...FX[1]!.card, face: { ...FX[1]!.card.face!, conv: { grant: "ctx_1", gateway: "gw", accountId: "acc", projectId: "p1" } } };
const conv = renderToStaticMarkup(<MsgCardView card={convCard} channel="g1" seq={7} />);
ok(order(conv, ['data-slot="turn-meta"', "data-turn-conv", "看对话"]) && conv.indexOf("data-turn-conv") < conv.indexOf("</p>", conv.indexOf('data-slot="turn-meta"')), "盖了会话的桥接卡, 卡尾首行右端有 看对话 (#2120 一)");
ok(!renderToStaticMarkup(<MsgCardView card={convCard} />).includes("data-turn-conv") && !renderToStaticMarkup(<MsgCardView card={FX[1]!.card} channel="g1" />).includes("data-turn-conv"), "没盖会话 (CLI 直发, 旧卡) 或不在群里的不出 看对话");
const tailed = renderToStaticMarkup(<MsgCardView card={{ ...FX[1]!.card, tail: [{ at: 1, text: "已告诉 派活助手: 已完成", tone: "success" }] }} />);
ok(order(tailed, ['data-slot="turn-meta"', "已告诉 派活助手: 已完成"]), "并进来的通知是卡尾小字, 在状态行下面 (#1835)");
ok(order(going, ["收到, 开始做", 'data-kit="album"', "群晖 DSM 7 桌面", "飞牛 fnOS 桌面"]), "首段在前, 两张带说明的图聚成一组宫格");
ok(going.includes("正在取"), "还在取的图是宫格里转圈的一格");
const done = html("done");
ok(done.includes("已停下") && !done.includes("正在执行"), "落定后写已停下 (不写已完成, #2422), 没有进行中一行");
ok(!done.includes("展开全文") && says(done) === mdN("done"), "长结论也直接摊在气泡里, 不用点开 (#15364)");
ok(done.includes("2 分") && done.includes("3 步操作"), "小事实用时在下方一行, 操作收成一行");
ok(order(done, ["做完了", "群晖 DSM 7 桌面", "飞牛 fnOS 桌面", "Unraid 7 首页", "三家布局对比", "NAS 首页调研.pdf"]), "完成卡顺序同样例");
ok((done.match(/<figure/g) ?? []).length === 4 && !done.includes(">+"), "四张图一组 2x2, 没有 +N");
ok(done.includes("下载 NAS 首页调研.pdf"), "文件卡带下载键");
const error = html("error");
ok(error.includes("出错") && error.includes("网关断开") && error.includes("没取到"), "出错: 提示一行, 没取到的附件写明");
ok(!error.includes('data-kit="album"') && error.includes("群晖 DSM 7 桌面"), "单张图不成宫格, 说明写在下面");
const six = { state: "done", parts: [{ type: "media", media: Array.from({ length: 6 }, (_, i) => ({ kind: "image", name: `p${i}.png`, id: `p${i}` })) }], face: FX[1]!.card.face } as MsgCard;
const more = renderToStaticMarkup(<MsgCardView card={six} />);
ok((more.match(/<figure/g) ?? []).length === 4 && more.includes("+2"), "六张图只画 4 格, 第 4 格 +2");
ok(order(done, ['data-slot="turn-say"', 'data-slot="turn-meta"', "已停下"]), "说的话在上, 状态一行在下");
const old = renderToStaticMarkup(<MsgCardView card={{ state: "done", parts: [{ type: "markdown", text: "好" }] }} />);
ok(!old.includes('data-slot="turn-card"') && old.includes("好"), "旧卡 (#685) 没有 face 照旧画");
ok(!html("done").includes("inset-y-0 left-0 w-1"), "QQ 排法回合卡没有侧色条 (#808)");
appearance.set({ chat: "multica" });
ok(!html("done").includes("inset-y-0 left-0 w-1"), "时间线排法回合卡没有侧色条");
const folded = html("done");
ok(!folded.includes('data-slot="turn-fold"') && says(folded) === mdN("done") && folded.includes("做完了") && folded.includes("NAS 首页调研.pdf"), "Multica 排法: 说的话全部直接摊开, 不收成一行 (#15364)");
ok(html("going").includes("正在执行 generate_image"), "进行中一行照样在");
ok(turnFoldSummary([{ type: "markdown", text: "a" }, { type: "steps", steps: [{ name: "x", status: "done" }, { name: "y", status: "done" }] }, { type: "note", text: "n" }] as MsgCard["parts"]) === "回复 1 段 · 操作 2 步 · 提示", "过程一行按种类数");
appearance.set({ chat: "qq" });
const withIns = renderToStaticMarkup(<MsgCardView card={{ ...FX[1]!.card, parts: [{ type: "markdown", text: "早先的一段说明\n第二行", at: 1 }, { type: "markdown", text: "收到, 开始改", at: 2 }, { type: "note", tone: "info", text: "记得用最新主线", ins: 9, by: "HX", at: 3 }, { type: "markdown", text: "好, 切到最新主线", at: 4 }] }} />);
ok((withIns.match(/data-slot="turn-insert"/g) ?? []).length === 1 && />HX<\/span><span>补充</.test(withIns) && withIns.includes("记得用最新主线") && /data-mine=""[^>]*aioa-msg-bubble/.test(withIns), "补充按位置插进对话, 靠右画成自己的气泡 (#827)");
ok(order(withIns, ["收到, 开始改", "记得用最新主线", "好, 切到最新主线"]), "补充按插入位置排");
const withFace = renderToStaticMarkup(<MsgCardView card={{ ...FX[1]!.card, parts: [{ type: "note", tone: "info", text: "再加一条", ins: 9, by: "HX", uid: "u1", at: 3 }] }} />);
ok(/data-slot="turn-insert-avatar"/.test(withFace) && withFace.indexOf("再加一条") < withFace.indexOf("turn-insert-avatar"), "卡内补充气泡带补充人头像, 画在气泡右边 (#29821)");
ok(withIns.includes("早先的一段说明") && withIns.includes("第二行") && !withIns.includes('data-slot="turn-preview"'), "更早的段也直接摊开, 不收成预览 (#15364)");
console.log(`msg-card.check: ${n} 项通过`);
