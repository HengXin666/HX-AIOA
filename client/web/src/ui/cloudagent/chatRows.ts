import type { CloudMessage, CloudMessageBlock } from "@hx-aioa/protocol";
import { startsRun } from "../chat-view/model";

// 云 Agent 对话接群聊视图 (chat-view) 的适配层: CloudMessage -> 群聊同款消息行要的东西。
// role user 是 "我" (右侧, 主色气泡), assistant 是对方 (左侧, 账号头像); 附件 (media) 画成群聊同款附件;
// 正在工作的临时气泡 (实时动态 + 工具过程 + 逐字) 也是一行, 带 "生成中" 小标识。

// 上游消息没有引用字段, 引用降级为正文里的 markdown 引文 (与安卓同一格式):
//   "> " + 被引用原文前 80 字 (换行与连续空白先合并成一个空格, 按字形截不切断表情, 不加省略号) + "\n\n" + 正文
// 空一行保证 CommonMark 下正文不被并进引用块; 显示时再从正文开头认出来, 画成群聊同款引用行。
export const QUOTE_PREFIX = "> ";
const QUOTE_RE = /^> ([^\n]*)\n\n([\s\S]*)$/;
// 引文最多带这么多字 (字形)
export const QUOTE_MAX = 80;

export type CaQuote = { who: string; text: string };

const graphemes = (s: string): string[] => Array.from(new Intl.Segmenter("zh", { granularity: "grapheme" }).segment(s), (x) => x.segment);

/** 引文: 合并成一行, 取前 80 个字形, 不加省略号。 */
export function quoteText(text: string): string {
  return graphemes(text.replace(/\s+/g, " ").trim()).slice(0, QUOTE_MAX).join("");
}

/** 输入框上方引用条显示的那一句: "名字: 引文" (只在界面上, 不进正文) */
export const quoteLabel = (q: CaQuote) => `${q.who}: ${quoteText(q.text)}`;

/** 发出去的正文: 有引用时前面拼 "> 引文" 与一个空行。 */
export function withQuote(q: CaQuote | null, body: string): string {
  const t = q ? quoteText(q.text) : "";
  return t ? `${QUOTE_PREFIX}${t}\n\n${body}` : body;
}

/** 正文开头的引文拆出来; 没有时 quote 为空。 */
export function splitQuote(text: string): { quote?: string; body: string } {
  const m = QUOTE_RE.exec(text);
  return m && m[1] ? { quote: m[1], body: m[2] ?? "" } : { body: text };
}

export type CaRow = {
  id: string;
  mine: boolean;
  ts: number;
  // 头像与名字只在连续几条的第一条画 (群聊同一规则)
  head: boolean;
  // 复制 / 转发 / 引用用的正文 (用户的去掉引文前缀; Agent 的是原始 markdown)
  text: string;
  quote?: string;
  // Agent 的块 (markdown, 工具, 状态, 错误); 用户的为空, 正文按纯文本画
  blocks: CloudMessageBlock[];
  media: NonNullable<CloudMessage["media"]>;
  // 正在工作的临时气泡
  temp: boolean;
};

/** 消息 -> 行; 没有正文, 块与附件的消息不画。tempId 是正在工作的那条。 */
export function toRows(list: CloudMessage[], tempId?: string): CaRow[] {
  const out: CaRow[] = [];
  for (const m of list) {
    const mine = m.role === "user";
    const media = m.media ?? [];
    const { quote, body } = mine ? splitQuote(m.text) : { quote: undefined, body: m.text };
    // 只有附件时 text 是 "[图片] x" 摘要, 不再当正文画
    const blocks: CloudMessageBlock[] = mine ? [] : m.blocks.length ? m.blocks : m.text && !media.length ? [{ type: "markdown", text: m.text }] : [];
    if (mine ? !body && !media.length : !blocks.length && !media.length) continue;
    const prev = out[out.length - 1];
    const head = startsRun(prev && { sender: prev.mine ? "me" : "agent", ts: prev.ts }, { sender: mine ? "me" : "agent", ts: m.createdAt });
    out.push({ id: m.id, mine, ts: m.createdAt, head, text: mine ? body : m.text, ...(quote ? { quote } : {}), blocks, media, temp: m.id === tempId });
  }
  return out;
}
