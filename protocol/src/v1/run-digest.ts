// 长答案的确定性摘要 (不用模型): 群里 Agent 的长回复只露 标题 + 最多 3 条关键行, 两端同一份规则与样例 (protocol/fixtures/run-fold/digest.json)
export const ANSWER_DIGEST_POINT = "ui.chat.answer.digest";
// 摘要最多几行 (标题 1 + 关键行), 每行最多几个字
export const DIGEST_LINES = 4;
export const DIGEST_LINE_CHARS = 72;
// 纯文字 (不算代码) 超过这么多字, 或文字块超过这么多个才折; 有代码块或表格一律折
export const DIGEST_LONG_CHARS = 280;
export const DIGEST_LONG_LINES = 8;
// 两三个字的小标题 ("原因" "修法") 并进它下面第一行, 不单独占行
const DIGEST_LEAD_CHARS = 8;
const DIGEST_SHORT_HEAD = 4;
export const DIGEST_KEY_RE = /(结论|建议|需要你|需要.{0,8}(确认|决定|批准|看)|请.{0,6}(确认|批准|决定|看下)|风险|阻塞|下一步|原因|根因|决定|修法|改法|TODO|待办)/;
export const DIGEST_STRONG_RE = /(结论|需要你|需要.{0,8}(确认|决定|批准)|请.{0,6}(确认|批准|决定))/;
// 代码块按语言写成什么 ("日志 64 行")
export const DIGEST_LANG_LABEL: Record<string, string> = { log: "日志", diff: "改动" };
export const DIGEST_CODE_LABEL = "代码";

export type MdBlock =
  | { t: "p"; text: string }
  | { t: "h"; level: number; text: string }
  | { t: "li"; depth: number; ordered: boolean; text: string }
  | { t: "code"; lang: string; lines: string[] }
  | { t: "table"; rows: string[][] }
  | { t: "quote"; text: string };

const FENCE = /^\s*```\s*([\w+-]*)/;
const FENCE_END = /^\s*```/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|[\s:|-]+\|\s*$/;

/** markdown 粗解析, 只认块结构: 段落, 标题, 条目 (含层级), 代码围栏, 表格, 引用。 */
export function parseMd(md: string): MdBlock[] {
  const out: MdBlock[] = [];
  const lines = String(md || "").replace(/\r/g, "").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", text: para.join(" ").trim() });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const fence = l.match(FENCE);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !FENCE_END.test(lines[i]!); i++) body.push(lines[i]!);
      out.push({ t: "code", lang: fence[1] || "", lines: body });
      continue;
    }
    if (!l.trim()) {
      flush();
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      out.push({ t: "h", level: m[1]!.length, text: m[2]!.trim() });
    } else if ((m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      flush();
      out.push({ t: "li", depth: Math.floor(m[1]!.length / 2), ordered: /\d/.test(m[2]!), text: m[3]!.trim() });
    } else if (TABLE_ROW.test(l)) {
      flush();
      const rows: string[][] = [];
      for (; i < lines.length && TABLE_ROW.test(lines[i]!); i++) if (!TABLE_RULE.test(lines[i]!)) rows.push(lines[i]!.trim().slice(1, -1).split("|").map((c) => c.trim()));
      i--;
      out.push({ t: "table", rows });
    } else if ((m = l.match(/^\s*>\s?(.*)$/))) {
      flush();
      out.push({ t: "quote", text: m[1]! });
    } else para.push(l.trim());
  }
  flush();
  return out;
}

/** 去掉行内 markdown (图片, 链接, 加粗, 行内代码), 空白并成一个。 */
export const mdPlain = (s: string): string =>
  String(s || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
const clip = (s: string, n = DIGEST_LINE_CHARS) => (s.length > n ? s.slice(0, n - 1).replace(/[\s,，、;；:：]+$/, "") + "…" : s);
const sentences = (s: string) => (s.match(/[^。！？!?]+[。！？!?]?/g) || []).map((x) => x.trim()).filter(Boolean);
/** 字数写法: 不到 100 照写, 不到 1000 按 10 取整, 再多按 100; "约 N 字" 由调用方加。 */
export const digestApprox = (n: number): number => (n < 100 ? n : n < 1000 ? Math.round(n / 10) * 10 : Math.round(n / 100) * 100);

export type DigestLine = { text: string; kind: "key" | "head" | "item" | "text" };
export type AnswerDigest = { title: string; lines: DigestLine[]; code: { lang: string; n: number }[]; tables: number; chars: number; approx: number; long: boolean; askMe: boolean; rest: number };
type Cand = { text: string; kind: "head" | "item" | "sub" | "text"; lead?: string; bold?: boolean };
type Prose = Exclude<MdBlock, { t: "code" } | { t: "table" }>;

const mentionRe = (me: string) => new RegExp(`@${me.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w\\u4e00-\\u9fa5])`);

function candidates(prose: Prose[]): Cand[] {
  const out: Cand[] = [];
  const lead = new Map<number, string>();
  prose.forEach((b, bi) => {
    const nx = prose[bi + 1];
    if (b.t === "h" && mdPlain(b.text).length <= DIGEST_LEAD_CHARS && bi > 0 && nx && (nx.t === "li" || nx.t === "p")) return void lead.set(bi + 1, mdPlain(b.text));
    const ld = lead.get(bi) ?? "";
    if (b.t === "h") out.push({ text: mdPlain(b.text), kind: "head" });
    else if (b.t === "li") out.push({ text: (ld ? `${ld}: ` : "") + mdPlain(b.text), lead: ld, kind: b.depth ? "sub" : "item", bold: /^\*\*[^*]+\*\*/.test(b.text) });
    else if (b.t === "p") sentences(mdPlain(b.text)).forEach((s, si) => out.push({ text: (ld && !si ? `${ld}: ` : "") + s, lead: si ? "" : ld, kind: "text" }));
  });
  return out;
}

function scoreOf(c: Cand, me?: string): number {
  let s = c.kind === "head" ? 2 : c.kind === "item" ? (c.bold ? 2 : 1) : c.kind === "sub" ? -1 : 0;
  if (DIGEST_KEY_RE.test(c.text)) s += 3;
  if (DIGEST_STRONG_RE.test(c.text)) s += 2;
  if (c.lead && c.kind === "sub") s += 1;
  if (me && c.text.includes(`@${me}`)) s += 4;
  if (c.kind === "head" && c.text.length <= DIGEST_SHORT_HEAD && !DIGEST_KEY_RE.test(c.text)) s -= 2;
  return s;
}

/**
 * 切点 ui.chat.answer.digest 的 core: 长正文的确定性摘要。title 是前两块里的标题, 否则第一句; lines 是标题之外最多 3 行,
 * 按分数挑 (结论 / 需要你 等词 +3, 强词再 +2, @ 了 me +4, 加粗条目与小标题 2, 条目 1, 句子 0, 子条目 -1), 再按原文顺序排;
 * long: 要不要折; askMe: 正文 @ 了 me (me 是显示名, 正文里写的是 @名字)。
 */
export function digest(md: string, opt: { me?: string } = {}): AnswerDigest {
  const me = opt.me;
  const blocks = parseMd(md);
  const code = blocks.flatMap((b) => (b.t === "code" ? [{ lang: b.lang, n: b.lines.length }] : []));
  const tables = blocks.filter((b) => b.t === "table");
  const prose = blocks.filter((b): b is Prose => b.t !== "code" && b.t !== "table");
  const chars = prose.reduce((s, b) => s + mdPlain(b.text).replace(/\s/g, "").length, 0) + tables.reduce((s, b) => s + b.rows.flat().join("").length, 0);
  const long = chars > DIGEST_LONG_CHARS || prose.length + tables.length > DIGEST_LONG_LINES || code.length > 0 || tables.length > 0;
  const askMe = !!me && mentionRe(me).test(String(md || ""));
  const cands = candidates(prose);
  const firstHead = cands.findIndex((c) => c.kind === "head");
  const titleFrom = firstHead >= 0 && firstHead <= 1 ? firstHead : cands.findIndex((c) => c.kind !== "sub");
  const title = titleFrom >= 0 ? clip(cands[titleFrom]!.text.replace(/[。.]$/, "")) : "";
  const pool = cands.map((c, i) => ({ ...c, i, s: scoreOf(c, me) })).filter((c) => c.i !== titleFrom && c.text.length > 1);
  const want = DIGEST_LINES - (title ? 1 : 0);
  const least = Math.min(2, want);
  let pick = pool.filter((c) => c.s >= 1).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, want);
  if (pick.length < least) pick = pick.concat(pool.filter((c) => !pick.includes(c) && c.s >= 0).slice(0, least - pick.length));
  pick.sort((a, b) => a.i - b.i);
  const lines = pick.map((c): DigestLine => ({ text: clip(c.text), kind: c.s >= 3 ? "key" : c.kind === "head" ? "head" : c.kind === "text" ? "text" : "item" }));
  return { title, lines, code, tables: tables.length, chars, approx: digestApprox(chars), long, askMe, rest: Math.max(0, pool.length - pick.length) };
}

/** 展开键后面的小字: "约 450 字 · 日志 64 行 · 代码 13 行 · 表格 1"。 */
export function digestFacts(d: Pick<AnswerDigest, "approx" | "code" | "tables">): string {
  const bits = [`约 ${d.approx} 字`, ...d.code.map((c) => `${DIGEST_LANG_LABEL[c.lang] ?? DIGEST_CODE_LABEL} ${c.n} 行`)];
  if (d.tables) bits.push(`表格 ${d.tables}`);
  return bits.join(" · ");
}
