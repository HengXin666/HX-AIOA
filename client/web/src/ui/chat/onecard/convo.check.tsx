// #2340 二版 卡里对话气泡自测: node --import tsx client/web/src/ui/chat/onecard/convo.check.tsx (不进应用包)
// 主人定的规矩: 能收起的只有整张卡与系统一栏, 聊天内容 (卡里卡外的气泡) 不截断, 不折行数, 不收起
import { renderToStaticMarkup } from "react-dom/server";
import type { Message } from "../../../core/chats";
import FX from "./sample.json";
import type { ConvEntry } from "./model";

// FileView 引到读本机存储的模块, 先垫一个内存版
const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
const { BubbleView, bubbleMenu } = await import("./Convo");
// 应用包不带 node 类型, 读源码用动态模块名
const { readFileSync } = (await import(`node:${"fs"}`)) as { readFileSync: (u: URL, enc: "utf8") => string };

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const CLAMP = /line-clamp|truncate|max-h-|overflow-hidden|text-ellipsis|展开|收起/;

// 样例里最长的一条回复 (前端开发-探针样式 23:23 的回合卡, 多段, 几十行) 原样进气泡
const m = (FX.messages as unknown as Message[]).find((x) => x.seq === 34628)!;
const parts = (m as { data: { card: { parts: { type: string; text?: string }[] } } }).data.card.parts;
const md = parts.flatMap((p) => (p.type === "markdown" && p.text ? [p.text] : []));
const e: ConvEntry = { key: "m34628", seq: 34628, at: m.ts, id: m.source.id, who: m.source.name, human: false, add: false, to: [{ id: "ctx:ctx_93e415fec16ac870", name: "4B-Muse之王" }], blocks: md.map((text) => ({ t: "md" as const, text })), m };
const html = renderToStaticMarkup(<BubbleView e={e} avatar={<span data-avatar="" />} />);
const lines = md.join("\n").split("\n").filter((l) => l.trim()).length;
ok(lines > 20, `样例够长 (${lines} 行)`);
// 胶囊 (@ 提及, PR / issue 链接) 自己的名字可以省略, 不算正文; 其余元素 (气泡, 段落, 列表) 不许截
// 回合卡画成回合块 (切点 ui.chat.turn.run): 过程行 (步骤, 清单, 收起行) 是状态不是聊天内容, 附件宫格是图; 只核答案那段
const answerAt = html.indexOf('data-slot="run-answer"');
ok(html.includes('data-slot="run-block"') && answerAt > 0 && !html.includes('data-slot="run-digest"'), "回合卡在气泡里画成回合块, 答案全文不收成摘要");
const answerEnd = html.indexOf('data-slot="run-media"', answerAt);
const body = html.slice(answerAt, answerEnd > 0 ? answerEnd : undefined).replace(/<a [^>]*>.*?<\/a>/g, "").replace(/<[^>]*data-conv-mention[^>]*>/g, "");
ok(!CLAMP.test(body), "气泡里没有行数截断 / 省略号 / 展开收起");
// 每一行正文都在画出来的气泡里: 取每行最长的一段中文 (Markdown 记号, 链接与 #号胶囊之外的字) 去找
const words = md.join("\n").split("\n").flatMap((l) => {
  const runs = l.match(/[\u4e00-\u9fff，。、：；（）！？“”「」]{4,}/g) ?? [];
  const w = runs.sort((x, y) => y.length - x.length)[0];
  return w ? [w] : [];
});
const plain = html.replace(/<[^>]+>/g, "");
const miss = words.filter((w) => !plain.includes(w));
ok(miss.length === 0, `全文都画出来了 (缺 ${miss.length} 行: ${miss.slice(0, 2).join(" | ")})`);
ok(html.includes('data-conv-mention="ctx:ctx_93e415fec16ac870"') && html.includes("@4B-Muse之王"), "@ 目标画成提及胶囊");
ok(html.includes('data-conv-who="ctx:ctx_228fb1605f0b7f2e"') && html.includes("前端开发-探针样式"), "气泡写说话人自己的名字");

// 人的补充靠右, 用自己发言的气泡色
const h = renderToStaticMarkup(<BubbleView e={{ key: "m34603", seq: 34603, at: m.ts, id: "u", who: "Heng_Xin", human: true, add: true, to: [], blocks: [{ t: "md", text: "包括功能" }] }} avatar={<span />} />);
ok(h.includes('data-conv-side="human"') && h.includes("data-mine") && h.includes("补充"), "补充靠右, 标 补充");

// #2394 (议题#35510): 卡里的气泡自己接右键 / 长按, 菜单回复的是这一条 (不是锚); 不给 onMenu (截图, 没有动作) 时不接
const own = renderToStaticMarkup(<BubbleView e={e} avatar={<span />} onMenu={() => {}} />);
ok(own.includes("data-own-row"), "给了菜单的气泡标 data-own-row, 锚那一行的左滑与右键不接它");
ok(!html.includes("data-own-row"), "没给菜单的气泡不标");
const got: string[] = [];
const items = bubbleMenu(m, { onReply: (x) => got.push(`reply:${x.seq}`), onForward: (x) => got.push(`fwd:${x.seq}`), onSelect: (x) => got.push(`sel:${x.seq}`), onDelete: () => {} });
ok(items[0]!.label === "回复", "菜单第一项是回复");
items[0]!.onSelect();
items.find((i) => i.label === "转发")!.onSelect();
ok(got.join(",") === "reply:34628,fwd:34628", `回复与转发作用在气泡那一条 (${got.join(",")})`);

// 源码守门: 卡里的气泡 (Convo.tsx) 与卡 (OneCard.tsx) 对正文不写截断类名; OneCard 里的 truncate 只给名字与出错那一行人话
const convo = readFileSync(new URL("./Convo.tsx", import.meta.url), "utf8").split("\n").filter((l) => !l.trim().startsWith("//"));
ok(!convo.some((l) => CLAMP.test(l)), "Convo.tsx 不写截断 / 折叠");
const card = readFileSync(new URL("./OneCard.tsx", import.meta.url), "utf8");
ok(!/line-clamp/.test(card), "OneCard.tsx 不按行数折");
console.log(`onecard convo.check 通过 ${n} 项 (最长回复 ${lines} 行全文画出)`);
