import { SWEEP, closeOf } from "./check-glow-css";

// 流光着色守卫的安卓部分 (#577): 按函数判; 无限循环与渐变画笔同函数就报, 一次性动画只在画笔参数用到动画绑定的值时报
const INFINITE = /\b(rememberInfiniteTransition|infiniteRepeatable|withInfiniteAnimationFrame\w*|withFrameNanos|withFrameMillis)\b/;
// animateItem / animateContentSize / animateEnterExit / animateScroll* 只动布局或滚动, 不算
const ONE_SHOT = /\b(animate(?!Item\b|ItemPlacement\b|ContentSize\b|EnterExit\b|Scroll)\w*|updateTransition|Animatable|rememberInfiniteTransition)\b/;
const BRUSH = String.raw`\bBrush\.(?:Companion\.)?(?:linear|horizontal|vertical|radial)Gradient\b|\b(?:Linear|Radial)GradientShader\b|\b(?:android\.graphics\.)?(?:Linear|Radial)Gradient(?=\s*\()`;
const COMPANION = ["linearGradient", "horizontalGradient", "verticalGradient", "radialGradient"];
const COMMENT = /^\s*(\/\/|\*|\/\*)/;
// 着色类 (Lighten, Screen, Overlay ...) 只在 KitGlow, 这里只放行 Porter-Duff 合成类
const PD = ["Src", "SrcOver", "Dst", "DstOver", "Clear", "SrcIn", "DstIn", "SrcOut", "DstOut", "SrcAtop", "DstAtop", "Xor"];
const PD_MODE = new Set(PD.map((m) => m.replace(/(?<=.)([A-Z])/g, "_$1").toUpperCase()));
const LINE_RULES: [RegExp, string][] = [
  [/\b(BlendMode|PorterDuff\.Mode)\s+as\s+\w/, "给混合模式起别名绕过白名单, 改用 Modifier.kitGlow / KitGlow"],
  [/\bRuntimeShader\b|\bRuntimeEffect\b/, "自写着色器光效, 改用 Modifier.kitGlow / KitGlow"],
  [/fun\s+[\w.]*(Shimmer|Sheen|Shine|Glint)\w*\(/, "自造扫光件, 改用 Modifier.kitGlow / KitGlow"],
  [/\bPlaceholderHighlight\.shimmer\b|\.shimmer\(\)/, "第三方扫光 (placeholder shimmer), 改用 Modifier.kitGlow / KitGlow"],
];

/** 本文件的渐变画笔写法: 固定的几种, 加上裸 import 的 Brush.Companion.xxxGradient 与起了别名的 */
function brushOf(text: string): RegExp {
  const names: string[] = [];
  for (const m of text.matchAll(/^\s*import\s+androidx\.compose\.ui\.graphics\.Brush\.Companion\.(\w+|\*)(?:\s+as\s+(\w+))?/gm)) {
    if (m[1] === "*") names.push(...COMPANION);
    else if (COMPANION.includes(m[1]!)) names.push(m[2] ?? m[1]!);
  }
  for (const m of text.matchAll(/^\s*import\s+[\w.]*\b(?:Linear|Radial)Gradient(?:Shader)?\s+as\s+(\w+)/gm)) names.push(m[1]!);
  return new RegExp([BRUSH, ...names.map((n) => String.raw`(?<![\w.])${n}(?=\s*\()`)].join("|"), "g");
}

/** 函数里被动画绑定的名字: val x by animate.. / val a = Animatable(..), animate(..) { v, _ -> x = v }, 以及由它们算出来的 val */
function animated(body: string): Set<string> {
  const names = new Set<string>();
  const binds = [...body.matchAll(/\b(?:val|var)\s+(\w+)\s*(?::\s*[\w<>?, ]+)?\s*(?:by|=)\s*([^\n]*)/g)].map((m) => [m[1]!, m[2]!] as const);
  for (const [n, rhs] of binds) if (ONE_SHOT.test(rhs)) names.add(n);
  for (const line of body.split("\n")) if (ONE_SHOT.test(line)) for (const m of line.matchAll(/->\s*([\w.]+)\s*=(?!=)/g)) names.add(m[1]!.split(".")[0]!);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [n, rhs] of binds) if (!names.has(n) && [...names].some((a) => used(rhs, a))) {
        names.add(n);
        grew = true;
      }
  }
  return names;
}

const used = (text: string, name: string) => new RegExp(String.raw`(?<![\w.])${name}\b(?!\s*=(?!=))`).test(text);

export function ktHits(src: string): string[] {
  const lines = src.split("\n").map((l) => (COMMENT.test(l) ? " ".repeat(l.length) : l));
  const out = new Set<string>();
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/\bBlendMode\.(\w+)/g)) if (!PD.includes(m[1]!)) out.add(`${i + 1}: 直接用着色类混合模式, 改用 Modifier.kitGlow / KitGlow (只放行 Porter-Duff 合成类)`);
    for (const m of l.matchAll(/\bPorterDuff\.Mode\.(\w+)/g)) if (!PD_MODE.has(m[1]!)) out.add(`${i + 1}: 直接用着色类混合模式, 改用 Modifier.kitGlow / KitGlow`);
    for (const [re, why] of LINE_RULES) if (re.test(l)) out.add(`${i + 1}: ${why}`);
  });
  const brush = brushOf(lines.join("\n"));
  const starts = lines.flatMap((l, i) => (/\bfun\s/.test(l) ? [i] : []));
  const ranges = [0, ...starts].map((a, k, all) => [a, (all[k + 1] ?? lines.length) - 1] as const);
  for (const [a, b] of ranges) {
    const body = lines.slice(a, b + 1).join("\n");
    const forever = INFINITE.test(body);
    const names = animated(body);
    for (const m of body.matchAll(brush)) {
      const line = a + body.slice(0, m.index).split("\n").length;
      const open = body.indexOf("(", m.index! + m[0].length);
      const args = open >= 0 ? body.slice(open, closeOf(body, open) + 1) : "";
      if (forever) out.add(`${line}: 渐变画笔与无限循环动画在同一个函数 = ${SWEEP}`);
      else if ([...names].some((n) => used(args, n))) out.add(`${line}: 渐变画笔的参数用了动画值 = ${SWEEP}`);
    }
  }
  return [...out];
}
