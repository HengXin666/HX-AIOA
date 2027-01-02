// check-docs 的 Markdown 切分: 按行给出是否在代码块里, 行内代码片段 (表格行带所在列的表头), 以及忽略标记

const IGNORE_LINE = "<!-- check-docs: ignore -->";
const IGNORE_NEXT = "<!-- check-docs: ignore-next-line -->";
const SPAN = /(`+)([^`]+?)\1(?!`)/g;

// 表格行按 | 切格, 行内代码里的 | 不算
function cells(text) {
  const out = [];
  let cur = "";
  let tick = false;
  for (const ch of text.trim().replace(/^\||\|$/g, "")) {
    if (ch === "`") tick = !tick;
    if (ch === "|" && !tick) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

// 每行 { n, text, fenced, spans, heads, section, ignored }; spans 是行内 `...` 的内容, heads[i] 是 spans[i] 所在列的表头 (不在表格里为 ""), section 是所在小节的标题
export function mdLines(md) {
  const out = [];
  let fence = null;
  let ignoreNext = false;
  let head = null;
  let section = "";
  md.split(/\r?\n/).forEach((text, i) => {
    const f = text.match(/^\s*(```+|~~~+)/);
    // 行内代码里提到标记 (如本说明) 不算
    const bare = text.replace(/`[^`]*`/g, "");
    const ignored = ignoreNext || bare.includes(IGNORE_LINE);
    ignoreNext = bare.includes(IGNORE_NEXT);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      head = null;
      out.push({ n: i + 1, text, fenced: true, spans: [], heads: [], section, ignored, marker: true });
      return;
    }
    if (fence) {
      out.push({ n: i + 1, text, fenced: true, spans: [], heads: [], section, ignored });
      return;
    }
    if (/^#{1,6}\s/.test(text)) section = text;
    const row = /^\s*\|/.test(text);
    if (!row) head = null;
    else if (!head) head = cells(text).map((c) => c.trim());
    const spans = [];
    const heads = [];
    const parts = row ? cells(text) : [text];
    parts.forEach((c, k) => {
      for (const m of c.matchAll(SPAN)) {
        spans.push(m[2].trim());
        heads.push(row ? (head[k] ?? "") : "");
      }
    });
    out.push({ n: i + 1, text, fenced: false, spans, heads, section, ignored });
  });
  return out;
}
