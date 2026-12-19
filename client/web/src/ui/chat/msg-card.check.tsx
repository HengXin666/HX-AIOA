// 回合卡自测 (#687, 切点 ui.message.card): node --import tsx client/web/src/ui/chat/msg-card.check.tsx; 只读服务端算好的字段, 部件按样例顺序画
import type { MsgCard } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import TURNS from "../../../../../protocol/fixtures/msg-card/turns.json";

// MsgCard 经 FileView 引到读本机存储的模块, 先垫一个内存版
const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
// 下面先按 QQ 排法核全部摊开的样子, 末尾再切回默认的 Multica 排法核过程收起
kv.set("aioa.appearance", JSON.stringify({ chat: "qq" }));
const { MsgCardView, turnEarlier, turnFoldSummary } = await import("./MsgCard");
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
ok(going.includes('data-slot="turn-card"'), "带 face 的画成回合卡");
ok(going.includes("工作中") && going.includes("正在执行 generate_image"), "进行中: 状态词与流光一行写上游此刻在做什么 (#712)");
ok(going.includes("更新于") && (going.match(/data-slot="part-time"/g) ?? []).length === FX[0]!.card.parts.length, "卡头更新于, 每段有时间 (#712)");
ok(!going.includes("执行记录") && renderToStaticMarkup(<MsgCardView card={FX[0]!.card} channel="g1" />).includes("执行记录"), "有群才给执行记录键");
ok(order(going, ["收到, 开始做", 'data-kit="album"', "群晖 DSM 7 桌面", "飞牛 fnOS 桌面"]), "首段在前, 两张带说明的图聚成一组宫格");
ok(going.includes("正在取"), "还在取的图是宫格里转圈的一格");
const done = html("done");
ok(done.includes("已完成") && !done.includes("正在执行"), "完成后没有进行中一行");
ok(done.includes("展开全文"), "长结论默认折叠");
ok(done.includes("2 分") && done.includes(`>${turnEarlier(FX[1]!.card.parts.slice(0, 3))}<`) && turnEarlier(FX[1]!.card.parts.slice(0, 3)) === "更早 3 段 · 操作 3 步", "小事实用时; 更早的三段合成一行 更早 3 段 · 操作 3 步 (#782)");
ok((done.match(/data-slot="turn-fold"/g) ?? []).length === 1 && !done.includes("3 步操作") && !done.includes("做完了"), "收起的更早段只占一行, 不再每段一行预览");
const bubbles = (h: string) => [...h.matchAll(/<li class="([^"]*)" data-slot="turn-sub"/g)].map((m) => m[1]!);
for (const name of ["going", "done", "error"]) {
  const h = html(name);
  ok(bubbles(h).length > 0 && bubbles(h).every((c) => c.split(" ").includes("aioa-msg-bubble")), `${name}: 每段都是一个 aioa-msg-bubble 气泡`);
  ok(!/>回复 \d+</.test(h) && !h.includes('data-slot="turn-preview"'), `${name}: 没有 "回复 n" 头行与逐段预览`);
}
ok(order(done, ["展开全文", "群晖 DSM 7 桌面", "飞牛 fnOS 桌面", "Unraid 7 首页", "三家布局对比", "NAS 首页调研.pdf"]), "完成卡顺序同样例");
ok((done.match(/<figure/g) ?? []).length === 4 && !done.includes(">+"), "四张图一组 2x2, 没有 +N");
ok(done.includes("下载 NAS 首页调研.pdf"), "文件卡带下载键");
const error = html("error");
ok(error.includes("出错") && error.includes("网关断开") && error.includes("没取到"), "出错: 提示一行, 没取到的附件写明");
const note = error.match(/<li class="([^"]*)" data-slot="turn-note"[^>]*>(.*?)<\/li>/);
ok(note && note[2]!.includes("网关断开") && !note[1]!.includes("aioa-msg-bubble") && !/(^| )(border|bg-)/.test(note[1]!) && note[2]!.includes('data-slot="part-time"'), "提示在气泡外一行, 无边框底色, 时间在行尾 (#782)");
ok(error.split("网关断开").length === 2, "提示只出现一次, 不在任何气泡里");
ok(!error.includes('data-kit="album"') && error.includes("群晖 DSM 7 桌面"), "单张图不成宫格, 说明写在下面");
const six = { state: "done", parts: [{ type: "media", media: Array.from({ length: 6 }, (_, i) => ({ kind: "image", name: `p${i}.png`, id: `p${i}` })) }], face: FX[1]!.card.face } as MsgCard;
const more = renderToStaticMarkup(<MsgCardView card={six} />);
ok((more.match(/<figure/g) ?? []).length === 4 && more.includes("+2"), "六张图只画 4 格, 第 4 格 +2");
const quoted = renderToStaticMarkup(<MsgCardView card={FX[1]!.card} quote={<span>回复 HX</span>} />);
ok(order(quoted, ['data-slot="turn-card"', "回复 HX", "已完成"]), "引用块在卡里, 卡头之上");
const old = renderToStaticMarkup(<MsgCardView card={{ state: "done", parts: [{ type: "markdown", text: "好" }] }} />);
ok(!old.includes('data-slot="turn-card"') && old.includes("好"), "旧卡 (#685) 没有 face 照旧画");
ok(!html("done").includes("inset-y-0 left-0 w-1"), "QQ 排法回合卡没有侧色条 (#808)");
appearance.set({ chat: "multica" });
ok(!html("done").includes("inset-y-0 left-0 w-1"), "时间线排法回合卡没有侧色条");
const folded = html("done");
const doneParts = FX[1]!.card.parts;
ok(folded.includes('data-slot="turn-fold"') && folded.includes(turnFoldSummary(doneParts.slice(0, -1))), "Multica 排法: 最后一段之前的过程收成一行");
ok((folded.match(/data-slot="turn-sub"/g) ?? []).length === 1 && folded.includes("NAS 首页调研.pdf") && !folded.includes("做完了"), "收起时只露最后一段");
ok(html("going").includes("正在执行 generate_image"), "收起时进行中一行照样在");
ok(turnFoldSummary([{ type: "markdown", text: "a" }, { type: "steps", steps: [{ name: "x", status: "done" }, { name: "y", status: "done" }] }, { type: "note", text: "n" }] as MsgCard["parts"]) === "回复 1 段 · 操作 2 步 · 提示", "过程一行按种类数");
appearance.set({ chat: "qq" });
const withIns = renderToStaticMarkup(<MsgCardView card={{ ...FX[1]!.card, parts: [{ type: "markdown", text: "早先的一段说明\n第二行", at: 1 }, { type: "markdown", text: "收到, 开始改", at: 2 }, { type: "note", tone: "info", text: "记得用最新主线", ins: 9, by: "HX", at: 3 }, { type: "markdown", text: "好, 切到最新主线", at: 4 }] }} />);
ok((withIns.match(/data-slot="turn-insert"/g) ?? []).length === 1 && withIns.includes("HX 补充") && withIns.includes("记得用最新主线"), "补充插在时间线上 (#805)");
ok(order(withIns, ["更早 2 段", "记得用最新主线", "好, 切到最新主线"]), "补充按插入位置排, 补充本身一直露出");
ok(withIns.includes(">更早 2 段<") && !withIns.includes("早先的一段说明"), "补充之前更早的段收成一行 更早 N 段");
console.log(`msg-card.check: ${n} 项通过`);
