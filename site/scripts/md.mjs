// 官网自带的小 Markdown 渲染器 (零依赖): 标题带锚点, 段落, 列表 (嵌套, 任务), 引用与 GitHub 提示块, 代码块, 表格, 分隔线, 行内样式
// render(src, { link(href) => href|null, img(src) => src }) => { html, headings: [{depth, id, text}], text }
const ALERTS = { NOTE: "说明", TIP: "提示", IMPORTANT: "重要", WARNING: "注意", CAUTION: "小心" };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function slugify(text, used) {
  let s = text.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*_~[\]()]/g, "").trim().replace(/[\s/]+/g, "-").replace(/[^\p{L}\p{N}-]/gu, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  if (!s) s = "h";
  let out = s;
  for (let i = 1; used.has(out); i++) out = `${s}-${i}`;
  used.add(out);
  return out;
}

const plain = (s) => s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*~]/g, "").replace(/<[^>]+>/g, "");

function inline(src, opt) {
  const codes = [];
  let s = src.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _t, c) => `\u0000${codes.push(`<code>${esc(c.trim())}</code>`) - 1}\u0000`);
  const htmls = [];
  s = s.replace(/<(\/?)(br|kbd|sub|sup|b|i|em|strong|code|span|img)\b([^>]*)>/gi, (m) => `\u0001${htmls.push(m) - 1}\u0001`);
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt, u) => `<img src="${esc(opt.img(u.replace(/&amp;/g, "&")))}" alt="${alt}" loading="lazy">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, t, u) => {
    const href = opt.link(u.replace(/&amp;/g, "&"));
    if (!href) return t;
    const ext = /^https?:/.test(href);
    return `<a href="${esc(href)}"${ext ? ' target="_blank" rel="noopener"' : ""}>${t}</a>`;
  });
  s = s.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (_, u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:])/g, (_, a, u) => `${a}<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)/g, "$1<em>$2</em>").replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => htmls[i]).replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i]);
  return s;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const isTableSep = (l) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l);
const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

export function render(src, opt = {}) {
  const o = { link: opt.link ?? ((h) => h), img: opt.img ?? ((h) => h) };
  const lines = src.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const used = new Set();
  const headings = [];
  const text = [];
  let i = 0;
  const out = [];

  function list(start) {
    const base = LIST_RE.exec(lines[start])[1].length;
    const ordered = /\d/.test(LIST_RE.exec(lines[start])[2]);
    const items = [];
    let j = start;
    while (j < lines.length) {
      const m = LIST_RE.exec(lines[j]);
      if (!m || m[1].length !== base) break;
      const body = [m[3]];
      j++;
      while (j < lines.length && lines[j].trim() && !(LIST_RE.test(lines[j]) && LIST_RE.exec(lines[j])[1].length <= base)) {
        if (LIST_RE.test(lines[j])) break;
        body.push(lines[j].trim());
        j++;
      }
      let sub = "";
      while (j < lines.length && LIST_RE.test(lines[j]) && LIST_RE.exec(lines[j])[1].length > base) {
        const r = list(j);
        sub += r.html;
        j = r.next;
      }
      const raw = body.join(" ");
      const task = /^\[( |x|X)\]\s+/.exec(raw);
      text.push(plain(raw));
      const content = task ? `<span class="task${task[1] === " " ? "" : " done"}" aria-hidden="true"></span>${inline(raw.slice(task[0].length), o)}` : inline(raw, o);
      items.push(`<li>${content}${sub}</li>`);
      if (j < lines.length && !lines[j].trim() && j + 1 < lines.length && LIST_RE.test(lines[j + 1]) && LIST_RE.exec(lines[j + 1])[1].length === base) j++;
    }
    return { html: `<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`, next: j };
  }

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      const code = body.join("\n");
      const lang = fence[2] || "";
      out.push(`<div class="code"><div class="code-h"><span>${esc(lang || "text")}</span><button type="button" class="copy" data-copy="${esc(code)}" aria-label="复制代码"><span>复制</span></button></div><pre><code>${esc(code)}</code></pre></div>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      const depth = h[1].length;
      const t = plain(h[2]);
      const id = slugify(t, used);
      headings.push({ depth, id, text: t });
      text.push(t);
      out.push(`<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-label="本节链接">#</a>${inline(h[2], o)}</h${depth}>`);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      const alert = /^\[!(\w+)\]\s*$/.exec(body[0] ?? "");
      if (alert && ALERTS[alert[1].toUpperCase()]) {
        const kind = alert[1].toUpperCase();
        out.push(`<div class="alert ${kind.toLowerCase()}"><b>${ALERTS[kind]}</b>${render(body.slice(1).join("\n"), o).html}</div>`);
      } else out.push(`<blockquote>${render(body.join("\n"), o).html}</blockquote>`);
      text.push(plain(body.join(" ")));
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : ""));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      const td = (tag, c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ""}>${inline(c, o)}</${tag}>`;
      text.push(plain(head.join(" ")), ...rows.map((r) => plain(r.join(" "))));
      out.push(`<div class="table"><table><thead><tr>${head.map((c, k) => td("th", c, k)).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => td("td", r[k] ?? "", k)).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (LIST_RE.test(line)) {
      const r = list(i);
      out.push(r.html);
      i = r.next;
      continue;
    }
    if (/^\s*<(p|div|details|summary|img|picture|table|br)\b/i.test(line)) {
      const body = [];
      while (i < lines.length && lines[i].trim()) body.push(lines[i++]);
      out.push(`<div class="raw">${body.join("\n").replace(/\ssrc="(?!https?:)([^"]+)"/g, (_, u) => ` src="${esc(o.img(u))}"`).replace(/\shref="(?!https?:|#)([^"]+)"/g, (_, u) => ` href="${esc(o.link(u) ?? "#")}"`)}</div>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|~~~|#{1,6}\s|>|([-*_])(\s*\2){2,}\s*$)/.test(lines[i]) && !LIST_RE.test(lines[i]) && !(lines[i].includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1]))) para.push(lines[i++].trim());
    if (!para.length) {
      para.push(lines[i++].trim());
    }
    text.push(plain(para.join(" ")));
    out.push(`<p>${inline(para.join("\n"), o).replace(/\n/g, " ")}</p>`);
  }
  return { html: out.join("\n"), headings, text: text.join("\n") };
}
