// 回合卡自测 (#687, 切点 ui.message.card): node --import tsx client/web/src/ui/chat/msg-card.check.tsx; 只读服务端算好的字段, 部件按样例顺序画
import type { MsgCard } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import TURNS from "../../../../../protocol/fixtures/msg-card/turns.json";

// MsgCard 经 FileView 引到读本机存储的模块, 先垫一个内存版
const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
const { MsgCardView } = await import("./MsgCard");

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
ok(going.includes("工作中") && going.includes("还在继续"), "进行中: 状态词与流光一行");
ok(order(going, ["收到, 开始做", "群晖 DSM 7 桌面", "nas3-dsm.jpg", "飞牛 fnOS 桌面", "nas3-fnos.jpg"]), "正文与图片按网关顺序, 首段在图片前");
ok(going.includes("正在取"), "还在取的附件转圈占位");
const done = html("done");
ok(done.includes("已完成") && !done.includes("还在继续"), "完成后没有进行中一行");
ok(done.includes("展开全文"), "长结论默认折叠");
ok(done.includes("2 分") && done.includes("3 步操作"), "小事实用时与操作折叠");
ok(order(done, ["做完了", "群晖 DSM 7 桌面", "飞牛 fnOS 桌面", "Unraid 7 首页", "三家布局对比", "NAS 首页调研.pdf"]), "完成卡顺序同样例");
const error = html("error");
ok(error.includes("出错") && error.includes("网关断开") && error.includes("没取到"), "出错: 提示一行, 没取到的附件写明");
const old = renderToStaticMarkup(<MsgCardView card={{ state: "done", parts: [{ type: "markdown", text: "好" }] }} />);
ok(!old.includes('data-slot="turn-card"') && old.includes("好"), "旧卡 (#685) 没有 face 照旧画");
console.log(`msg-card.check: ${n} 项通过`);
