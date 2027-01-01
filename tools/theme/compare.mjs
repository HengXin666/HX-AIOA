// gen-theme 的一部分: 两端同皮肤同明暗的语义令牌色值 (#500); Web 按 HX-UI 皮肤 + theme.json 的 web 覆盖解析, 安卓按 theme.json 的 android 解析
const entries = (o) => Object.entries(o).filter(([k]) => !k.startsWith("$"));
export const MODES = ["light", "dark"];
// 两端色值每个通道差不超过这个算相同 (oklch 换算的舍入)
const PAL_REF = /^([A-Z]\w*)\.(\w+)$/;
const pal = (theme, v) => {
  const m = PAL_REF.exec(v);
  return m ? (theme.android.palette[m[1]]?.[m[2]] ?? v) : v;
};
const TOLERANCE = 2;

const hex2 = (n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0").toUpperCase();
const gamma = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const num = (s, pct = 1) => (s.endsWith("%") ? (parseFloat(s) / 100) * pct : parseFloat(s));

/** oklch(L C H / A) -> #RRGGBB 或 #RRGGBBAA。 */
export function oklchHex(v) {
  const [main, alpha] = v.slice(v.indexOf("(") + 1, v.lastIndexOf(")")).split("/");
  const [L, C, H] = main.trim().split(/\s+/).map((s, i) => num(s, i === 1 ? 0.4 : 1));
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  const out = `#${rgb.map((x) => hex2(gamma(Math.min(1, Math.max(0, x))) * 255)).join("")}`;
  const al = alpha === undefined ? 1 : num(alpha.trim());
  return al >= 1 ? out : out + hex2(al * 255);
}

function resolver(vars) {
  const go = (v, depth = 0) => {
    if (depth > 8) throw new Error(`变量循环: ${v}`);
    if (v.startsWith("var(")) return go(vars[v.slice(4, -1).trim().replace(/^--/, "")] ?? "", depth + 1);
    if (v.startsWith("oklch(")) return oklchHex(v);
    return v.toUpperCase();
  };
  return go;
}

/** Web: HX-UI 皮肤的变量, 叠 AIOA 自己的变量与皮肤覆盖, 语义令牌取 web.vars 的第一个变量。 */
export function webColors(theme, hx, skin, mode) {
  const vars = { ...hx.skins[skin][mode] };
  const put = (o) => entries(o ?? {}).forEach(([k, v]) => (vars[k.replace(/^--/, "")] = pal(theme, v)));
  put(theme.web.root);
  put(theme.web.skins[skin]?.all);
  put(theme.web.skins[skin]?.[mode]);
  const r = resolver(vars);
  return Object.fromEntries(entries(theme.web.vars).map(([t, vs]) => [t, r(`var(${vs[0]})`)]));
}

/** 安卓: 默认主题 Minimal 的字段 (theme.json 的 android.light / dark), hx.* 取锁定皮肤。 */
export function androidColors(theme, hx, skin, mode) {
  const value = (v) => {
    if (v.startsWith("hx.")) return hx.skins[skin][mode][v.slice(3)].toUpperCase();
    if (v.startsWith("#")) return v.toUpperCase();
    const [group, key] = v.split(".");
    return theme.android.palette[group][key].toUpperCase();
  };
  const m = theme.android[mode];
  return Object.fromEntries(entries(theme.android.fields).map(([t, f]) => [t, m[f] ? value(m[f]) : ""]));
}

const channels = (h) => (h.slice(1).match(/../g) ?? []).map((x) => parseInt(x, 16));
export function sameColor(a, b) {
  const [x, y] = [channels(a.padEnd(9, "F")), channels(b.padEnd(9, "F"))];
  return a !== "" && b !== "" && x.every((v, i) => Math.abs(v - y[i]) <= TOLERANCE);
}

/** 每个令牌两端的值; 不同时要在 theme.json 的 compare.reasons 写明原因。 */
export function compareRows(theme, hx, skin) {
  const w = Object.fromEntries(MODES.map((m) => [m, webColors(theme, hx, skin, m)]));
  const a = Object.fromEntries(MODES.map((m) => [m, androidColors(theme, hx, skin, m)]));
  return entries(theme.tokens).map(([t]) => ({
    token: t,
    ...Object.fromEntries(MODES.map((m) => [m, { web: w[m][t], android: a[m][t], same: sameColor(w[m][t], a[m][t]), reason: theme.compare.reasons[t]?.[m] }])),
  }));
}

export function compareErrors(rows) {
  const errs = [];
  for (const r of rows) {
    for (const m of MODES) {
      const c = r[m];
      if (!c.same && !c.reason) errs.push(`compare: ${r.token} ${m} 两端不同 (Web ${c.web}, 安卓 ${c.android}), 在 design/theme.json 的 compare.reasons 写明原因或改成一致`);
      if (c.same && c.reason) errs.push(`compare.reasons.${r.token}.${m}: 两端已一致 (${c.web}), 删掉这条原因`);
    }
  }
  return errs;
}

/** 默认圆角 (#533): 安卓 appearance.radiusDefault 对 Web 的 HX-UI --radius (tokens.json 的 radius.lg, 即 --radius-lg: var(--radius)); 不同时要写 compare.reasons.radius.default。 */
export function compareRadius(theme, hx) {
  const web = hx.radius?.lg;
  const android = theme.appearance.radiusDefault;
  return { web, android, same: web === android, reason: theme.compare.reasons.radius?.default };
}

export function radiusErrors(theme, r) {
  const errs = Object.keys(theme.compare.reasons.radius ?? {}).filter((k) => k !== "default").map((k) => `compare.reasons.radius.${k}: 只能写 default`);
  if (!theme.appearance.radius.includes(r.android)) errs.push(`appearance.radiusDefault ${r.android} 不在 appearance.radius 可选里`);
  if (!r.same && !r.reason) errs.push(`compare: radius 默认圆角两端不同 (Web ${r.web}, 安卓 ${r.android}), 在 design/theme.json 的 compare.reasons.radius.default 写明原因或改成一致`);
  if (r.same && r.reason) errs.push(`compare.reasons.radius.default: 默认圆角两端已一致 (${r.web}), 删掉这条原因`);
  return errs;
}
