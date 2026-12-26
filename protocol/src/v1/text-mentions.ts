// Agent 正文里手写的 "@名字" 认成真 @ (#1781): 名字后面紧跟正文时 ("@Heng_Xin做完了") 补一个空格,
// 否则各端按 "@ 到空白为止" 画, 整行被当成一个 @ 名, 也没人收到。只认给定的候选名, 长的先比, 代码里的不算。
// 认出的全角 ＠ 写回成 @, 名字后是标点 (MENTION_STOP) 不补空格; Web MessageText 与安卓 Markdown.kt 按同一套边界只亮名字那段。

export type MentionCandidate = { id: string; name: string };
export type TextMentions = { text: string; ids: string[] };

// @ 前面是英文字母数字与邮箱符号时不算 (a@b.com), 同输入框 typedQuery (#801); 全角 ＠ 同 @
const BEFORE_BLOCK = /[A-Za-z0-9._%+-]/;
const WORD = /[A-Za-z0-9_]/;
const FENCE = "```";
/** @名字 到此为止的字: 空白与中英文标点。名字后紧跟它们不补空格, 两端高亮也以它为界。 */
export const MENTION_STOP_CHARS = ",.!?;:，。！？；：、)）]】」』》\"'”’…";
const STOP = (ch: string): boolean => /\s/.test(ch) || MENTION_STOP_CHARS.includes(ch);
/** 上下文同名序号 (ctx-render CtxNames 的 "#2"): 紧跟名字的 1 到 3 位算名字的一部分, 两端高亮同。 */
export const MENTION_SEQ_SUFFIX = "#\\d{1,3}(?!\\d)";
const SEQ_SUFFIX = new RegExp(`^${MENTION_SEQ_SUFFIX}`);

/** 正文里 @ 到的候选: 返回补好空格的正文与按出现顺序去重的 id; 没认出任何人时正文原样返回。 */
export function textMentions(text: string, candidates: readonly MentionCandidate[]): TextMentions {
  const names = candidates.filter((c) => c.name.trim()).sort((a, b) => b.name.length - a.name.length);
  const ids: string[] = [];
  if (!names.length || !/[@＠]/.test(text)) return { text, ids };
  let out = "";
  let i = 0;
  let inFence = false;
  let inCode = false;
  while (i < text.length) {
    if (text.startsWith(FENCE, i)) {
      inFence = !inFence;
      out += FENCE;
      i += FENCE.length;
      continue;
    }
    const ch = text[i]!;
    if (!inFence && ch === "`") inCode = !inCode;
    if (ch === "\n") inCode = false;
    const at = (ch === "@" || ch === "＠") && !inFence && !inCode && !(i > 0 && BEFORE_BLOCK.test(text[i - 1]!));
    const hit = at ? matchAt(text, i + 1, names) : undefined;
    if (!hit) {
      out += ch;
      i += 1;
      continue;
    }
    // Agent 读的上下文里同名的人带 "#2" 这类序号 (ctx-render CtxNames), 照抄过来的序号算名字的一部分
    const end = i + 1 + hit.name.length + (SEQ_SUFFIX.exec(text.slice(i + 1 + hit.name.length))?.[0].length ?? 0);
    out += "@" + text.slice(i + 1, end);
    if (!ids.includes(hit.id)) ids.push(hit.id);
    const next = text[end];
    if (next !== undefined && !STOP(next)) out += " ";
    i = end;
  }
  return { text: ids.length ? out : text, ids };
}

function matchAt(text: string, from: number, names: readonly MentionCandidate[]): MentionCandidate | undefined {
  for (const c of names) {
    const seg = text.slice(from, from + c.name.length);
    if (seg.length !== c.name.length || seg.toLowerCase() !== c.name.toLowerCase()) continue;
    // 英文名后面还接着英文字母数字是另一个词 ("@Hark" 不吃 "@Harkness"); 跟着 "#2" 序号的照认
    const next = text[from + c.name.length];
    if (next !== undefined && WORD.test(c.name.at(-1)!) && WORD.test(next)) continue;
    return c;
  }
  return undefined;
}
