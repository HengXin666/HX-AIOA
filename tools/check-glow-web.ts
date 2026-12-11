import { CLIP_TEXT, GRAD, MIX, SWEEP, SWEEP_NAME, closeOf, cssHits, endOfString, keyframesOf, lineAt, moves, animNames } from "./check-glow-css";

// 流光着色守卫的 TSX 部分 (#577): 无限循环按整个文件, 一次性动画只看包住渐变的 JSX 开标签与对象字面量, 模板串按 CSS 判
const INFINITE = /(?<![A-Za-z])infinite(?![A-Za-z-])|\b(repeat|iterations)\s*:\s*Infinity\b/;
// motion 的 animate 只在动位置类属性时会让渐变走起来
const MOVE_PROPS = /(?:^|[{,\s])["']?(x|y|translate\w*|left|right|top|bottom|backgroundPosition\w*|maskPosition\w*|WebkitMaskPosition\w*|--[\w-]+)["']?\s*:/;
const POS_PROPS = /\b(backgroundPosition|maskPosition|WebkitMaskPosition)\w*\s*:|["']--[\w-]+["']\s*:/;
const TW_STILL = new Set(["spin", "pulse", "ping", "bounce", "none"]);
// 渐变自己的属性, 动它们就是动渐变
const GRAD_ATTR = /^(offset|gradientTransform|stop-color|stopColor|stop-opacity|stopOpacity|spreadMethod|patternTransform)$/;
const MOVE_ATTR = /^(x|y|x1|x2|y1|y2|cx|cy|transform)$/;
const GRAD_ELEM = /^(linearGradient|radialGradient|stop|pattern)$/;
const SMIL = /^(animate|animateTransform|animateMotion|set)$/;
const COMMENT = /^\s*(\/\/|\*|\/\*)/;

const LINE_RULES: [RegExp, string][] = [
  [/mix-blend-mode|mixBlendMode|\bmix-blend-[a-z]/, MIX],
  [/background-blend-mode|backgroundBlendMode|\bbg-blend-[a-z]/, MIX],
  [/\bglobalCompositeOperation\b/, `canvas 合成模式 = ${MIX}`],
  [/<feBlend\b/, `SVG feBlend = ${MIX}`],
  [SWEEP_NAME, SWEEP],
  [/\baioa-glow\b|\bdata-look\b/, "手写 KitGlow 的类名或 data-look 绕开组件, 改用 <KitGlow>"],
  [/variant=["']shimmer["']/, "HX-UI 的 shimmer 按钮是另一套扫光, 改用 KitGlow 包住按钮"],
  [/\b(hx-shimmer-text|hx-btn-shimmer|animate-shimmer|ShimmerButton|WorkingIndicator)\b/, "HX-UI 自带的另一套扫光 (WorkingIndicator, hx-shimmer-text, ShimmerButton), 改用 KitGlow"],
];

type Span = { name: string; start: number; end: number; selfClose: boolean };

/** 从 < 起找开标签的 >, 属性里的 {} 与字符串跳过; 不像标签给 null */
function tagAt(text: string, start: number, name: string): Span | null {
  let depth = 0;
  for (let i = start + 1; i < text.length && i < start + 6000; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") i = endOfString(text, i);
    else if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") depth--;
    else if (depth === 0 && c === ">") return { name, start, end: i, selfClose: text[i - 1] === "/" };
    else if (depth === 0 && (c === ";" || c === "<")) return null;
    if (depth < 0) return null;
  }
  return null;
}

function tags(text: string): Span[] {
  const out: Span[] = [];
  for (const m of text.matchAll(/<([A-Za-z][\w.:-]*)/g)) {
    const t = tagAt(text, m.index!, m[1]!);
    if (t) out.push(t);
  }
  return out;
}

/** 对象字面量与 JSX 表达式容器 (前一个字符是 ( [ { = : , ? 或 return) */
function objects(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") {
      if (c !== "`") i = endOfString(text, i);
      continue;
    }
    if (c !== "{") continue;
    const before = text.slice(Math.max(0, i - 8), i).trimEnd();
    if (!/([([{=:,?]|\breturn)$/.test(before) || /=>$/.test(before)) continue;
    const end = closeOf(text, i);
    if (end > 0) out.push([i, end]);
  }
  return out;
}

/** 这一段 (开标签或对象) 里有没有会让渐变走起来的一次性动画 */
function oneShot(unit: string, kf: Map<string, Set<string>>): boolean {
  for (const m of unit.matchAll(/\banimation(?:-name|Name)?\s*:\s*(?:(["'`])([^"'`]*)\1|([^;,}\n]*))/g)) if (moves(animNames(m[2] ?? m[3] ?? ""), kf)) return true;
  if (/\.animate\(/.test(unit)) return true;
  for (const m of unit.matchAll(/\banimate=\{/g)) {
    const open = m.index! + m[0].length - 1;
    if (MOVE_PROPS.test(unit.slice(open, closeOf(unit, open) + 1))) return true;
  }
  for (const m of unit.matchAll(/\banimate-(\[[^\]\s]*\]|[\w-]+)/g)) {
    const v = m[1]!;
    if (TW_STILL.has(v)) continue;
    if (moves([v.startsWith("[") ? v.slice(1).split("_")[0]! : v], kf)) return true;
  }
  return false;
}

/** 动画值里直接动 background-position / mask-position / 变量, 不管有没有渐变 */
function animatesPosition(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\banimate=\{|\.animate\(|\buseAnimat\w*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const end = closeOf(text, open);
    if (end > 0 && POS_PROPS.test(text.slice(open, end))) out.push(m.index!);
  }
  return out;
}

/** SVG <animate*> / <set>: 在渐变里, 动渐变属性, 或在渐变填充的元素上移动 */
function smilHits(text: string, all: Span[]): number[] {
  const out: number[] = [];
  const closes = [...text.matchAll(/<\/([A-Za-z][\w.:-]*)\s*>/g)].map((m) => ({ name: m[1]!, at: m.index! }));
  const events = [...all.map((t) => ({ at: t.start, t })), ...closes.map((c) => ({ at: c.at, close: c.name }))].sort((a, b) => a.at - b.at);
  const stack: Span[] = [];
  for (const e of events) {
    if ("close" in e) {
      const i = stack.map((s) => s.name).lastIndexOf(e.close!);
      if (i >= 0) stack.length = i;
      continue;
    }
    const t = e.t!;
    if (SMIL.test(t.name)) {
      const own = text.slice(t.start, t.end);
      const attr = /attributeName=\{?["'`]([\w-]+)/.exec(own)?.[1] ?? "";
      const parent = stack[stack.length - 1];
      const filled = !!parent && /url\(#/.test(text.slice(parent.start, parent.end));
      const inGrad = stack.some((s) => GRAD_ELEM.test(s.name));
      if (inGrad || GRAD_ATTR.test(attr) || (filled && (/^animate(Transform|Motion)$/.test(t.name) || MOVE_ATTR.test(attr)))) out.push(t.start);
    }
    if (!t.selfClose) stack.push(t);
  }
  return out;
}

/** ${..} 换成等长空白, 模板串里的 CSS 才好切块 */
function templates(text: string): { at: number; css: string }[] {
  const out: { at: number; css: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'") i = endOfString(text, i);
    else if (c === "`") {
      const end = endOfString(text, i);
      let body = text.slice(i + 1, end);
      for (let k = body.indexOf("${"); k >= 0; k = body.indexOf("${", k + 1)) {
        const close = closeOf(body, k + 1);
        if (close < 0) break;
        body = body.slice(0, k) + " ".repeat(close - k + 1) + body.slice(close + 1);
      }
      if (/[{}]/.test(body)) out.push({ at: i + 1, css: body });
      i = end;
    }
  }
  return out;
}

export function webHits(src: string): string[] {
  const text = src.split("\n").map((l) => (COMMENT.test(l) ? " ".repeat(l.length) : l)).join("\n");
  const out = new Set<string>();
  text.split("\n").forEach((line, i) => {
    for (const [re, why] of LINE_RULES) if (re.test(line)) out.add(`${i + 1}: ${why}`);
  });
  const kf = keyframesOf(text);
  const grads = [...text.matchAll(GRAD), ...text.matchAll(CLIP_TEXT)].map((m) => m.index!);
  const infinite = INFINITE.test(text);
  const allTags = tags(text);
  const objs = objects(text);
  for (const p of grads) {
    const line = lineAt(text, p);
    if (infinite) {
      out.add(`${line}: 同一文件里渐变加无限循环动画 = ${SWEEP}`);
      continue;
    }
    const tag = allTags.filter((t) => t.start < p && p < t.end).pop();
    const obj = objs.filter(([a, b]) => a < p && p < b).pop();
    const units = [tag && text.slice(tag.start, tag.end + 1), obj && text.slice(obj[0], obj[1] + 1)];
    if (units.some((u) => u && oneShot(u, kf))) out.add(`${line}: 渐变和动画在同一个元素上 = ${SWEEP}`);
  }
  for (const p of animatesPosition(text)) out.add(`${lineAt(text, p)}: 动画里动 background-position / mask-position / 变量 = ${SWEEP}`);
  for (const p of smilHits(text, allTags)) out.add(`${lineAt(text, p)}: SVG <animate*> 动渐变 = ${SWEEP}`);
  for (const t of templates(text)) {
    const base = lineAt(text, t.at) - 1;
    for (const h of cssHits(t.css, "")) {
      const [n, why] = h.split(/: (.*)/s);
      out.add(`${Number(n) + base}: ${why}`);
    }
  }
  return [...out];
}
