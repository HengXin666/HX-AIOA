// 流光着色守卫的 CSS 部分与共用工具 (#577): 规则块解析, keyframes 表, 动画名判断
export type Kind = "web" | "css" | "kt";
export const MIX = "直接写混合模式, 改用 KitGlow";
export const SWEEP = "自造扫光 (渐变 + 动画), 改用 KitGlow";
// 渐变 (conic 是旋转环, 不算, #581); 渐变字也算
export const GRAD = /(?<!conic-)gradient\(|\bbg-gradient-to-|\bGradient\(/g;
export const CLIP_TEXT = /bg-clip-text|background-clip:\s*text|backgroundClip:\s*["'`]text|WebkitBackgroundClip|-webkit-background-clip:\s*text/g;
const GLOW_CSS = "client/web/src/index.css";
const GLOW_SEL = /^\.aioa-glow(-clip|-band)?(?![\w-])/;
const GLOW_KEYFRAMES = /^@(-webkit-)?keyframes\s+aioa-glow-/;
const KEYFRAMES = /^@(-webkit-)?keyframes\b/;
export const SWEEP_NAME = /@(-webkit-)?keyframes\s+[\w-]*(shimmer|sheen|shine|glint|glow|sweep)/i;
// 只动这些属性的 keyframes 不会让渐变走起来
const STILL_PROPS = new Set(["opacity"]);
const ANIM_WORDS = new Set(["infinite", "linear", "ease", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end", "alternate", "alternate-reverse", "normal", "reverse", "forwards", "backwards", "both", "running", "paused", "initial", "inherit", "unset"]);

export const lineAt = (text: string, pos: number) => text.slice(0, pos).split("\n").length;

/** 从开括号找配对的闭括号, 跳过字符串; 找不到给 -1 */
export function closeOf(text: string, open: number): number {
  const pairs: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
  const want: string[] = [];
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") {
      i = endOfString(text, i);
      continue;
    }
    if (pairs[c]) want.push(pairs[c]!);
    else if (c === want[want.length - 1]) {
      want.pop();
      if (!want.length) return i;
    }
  }
  return -1;
}

export function endOfString(text: string, at: number): number {
  const q = text[at];
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === q || (q !== "`" && text[i] === "\n")) return i;
  }
  return text.length;
}

/** keyframes 名 -> 里面动到的属性 */
export function keyframesOf(text: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const m of text.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)\s*\{/g)) {
    const open = m.index! + m[0].length - 1;
    const end = closeOf(text, open);
    const body = text.slice(open, end < 0 ? undefined : end);
    const props = out.get(m[1]!) ?? new Set<string>();
    for (const p of body.matchAll(/([a-zA-Z-]+)\s*:/g)) props.add(p[1]!.toLowerCase());
    out.set(m[1]!, props);
  }
  return out;
}

/** animation 简写或 animation-name 的值里的动画名 */
export function animNames(value: string): string[] {
  const names: string[] = [];
  for (const part of value.replace(/\([^()]*\)/g, "").split(",")) {
    const name = part.trim().split(/\s+/).find((t) => t && !ANIM_WORDS.has(t) && !/^-?[\d.]+(m?s)?$/.test(t));
    if (name) names.push(name);
  }
  return names;
}

/** 这些动画会不会让渐变走起来: 本文件 keyframes 只动 opacity 的不算, none 不算, 找不到的算 */
export function moves(names: string[], kf: Map<string, Set<string>>): boolean {
  return names.some((n) => {
    if (n === "none") return false;
    const props = kf.get(n);
    return !props || [...props].some((p) => !STILL_PROPS.has(p));
  });
}

type CssBlock = { stack: string[]; line: number; body: string };
type CssDecl = { text: string; line: number; stack: string[] };

/** 去掉注释后按 { ; } 切出规则块与声明, 每个带外层的块头 (选择器或 at-rule) */
export function parseCss(src: string): { blocks: CssBlock[]; decls: CssDecl[] } {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const stack: { header: string; line: number; body: string }[] = [];
  const blocks: CssBlock[] = [];
  const decls: CssDecl[] = [];
  let buf = "";
  let at = 1;
  let line = 1;
  for (const ch of text) {
    if (ch === "{") {
      stack.push({ header: buf.trim().replace(/\s+/g, " "), line: at, body: "" });
      buf = "";
    } else if (ch === ";" || ch === "}") {
      if (buf.trim()) {
        decls.push({ text: buf.trim(), line: at, stack: stack.map((s) => s.header) });
        if (stack.length) stack[stack.length - 1]!.body += `${buf.trim()};`;
      }
      buf = "";
      const b = ch === "}" ? stack.pop() : undefined;
      if (b) blocks.push({ stack: [...stack.map((s) => s.header), b.header], line: b.line, body: b.body });
    } else {
      if (!buf.trim()) at = line;
      buf += ch;
    }
    if (ch === "\n") line++;
  }
  return { blocks, decls };
}

/** 只有 client/web/src/index.css 放行: 在 @keyframes aioa-glow-* 里, 或最里层的选择器 (at-rule 往里看) 每一个都以 KitGlow 的三个类之一开头 */
export function glowOnly(stack: string[], file: string): boolean {
  if (file.replace(/\\/g, "/").replace(/^\.\//, "") !== GLOW_CSS) return false;
  const kf = stack.find((h) => KEYFRAMES.test(h));
  if (kf) return GLOW_KEYFRAMES.test(kf);
  const sel = [...stack].reverse().find((h) => !h.startsWith("@"));
  return !!sel && sel.split(",").every((s) => GLOW_SEL.test(s.trim()));
}

/** 选择器每一段最右边那个元素的类 (带伪元素), 两块共用一个就是同一个元素 */
function subjects(sel: string): Set<string> {
  const out = new Set<string>();
  for (const s of sel.split(",")) {
    const last = s.trim().split(/\s*[\s>+~]\s*/).pop() ?? "";
    const pseudo = /::?(before|after)\b/.exec(last)?.[1] ?? "";
    for (const c of last.matchAll(/[.#][\w-]+/g)) out.add(`${c[0]}${pseudo ? `::${pseudo}` : ""}`);
  }
  return out;
}

function blockMoves(body: string, kf: Map<string, Set<string>>): boolean {
  const names = [...body.matchAll(/(?:^|;)\s*animation(?:-name)?\s*:([^;]*)/g)].flatMap((m) => animNames(m[1]!));
  return moves(names, kf);
}

export function cssHits(src: string, file: string): string[] {
  const { blocks, decls } = parseCss(src);
  const kf = keyframesOf(src.replace(/\/\*[\s\S]*?\*\//g, ""));
  const out: string[] = [];
  for (const d of decls) {
    if (glowOnly(d.stack, file)) continue;
    if (/^(mix-blend-mode|background-blend-mode)\s*:/.test(d.text)) out.push(`${d.line}: ${MIX}`);
    const inKf = d.stack.some((h) => KEYFRAMES.test(h));
    if (inKf && /^((background-position|-webkit-mask-position|mask-position)(-[xy])?|--[\w-]+)\s*:/.test(d.text)) out.push(`${d.line}: keyframes 里动 background-position / mask-position / 变量就是扫光, 改用 KitGlow`);
  }
  const rules = blocks.filter((b) => !glowOnly(b.stack, file) && !b.stack.some((h) => KEYFRAMES.test(h)) && !b.stack[b.stack.length - 1]!.startsWith("@"));
  const moving = rules.filter((b) => blockMoves(b.body, kf));
  for (const b of blocks) if (!glowOnly(b.stack, file) && SWEEP_NAME.test(b.stack[b.stack.length - 1]!)) out.push(`${b.line}: ${SWEEP}`);
  for (const b of rules) {
    const grad = new RegExp(GRAD.source).test(b.body) || new RegExp(CLIP_TEXT.source).test(b.body);
    if (!grad) continue;
    const mine = subjects(b.stack[b.stack.length - 1]!);
    if (moving.includes(b)) out.push(`${b.line}: 同一块里渐变加动画 = ${SWEEP}`);
    else if (moving.some((m) => [...subjects(m.stack[m.stack.length - 1]!)].some((s) => mine.has(s)))) out.push(`${b.line}: 同一元素的另一块给渐变加了动画 = ${SWEEP}`);
  }
  return out;
}
