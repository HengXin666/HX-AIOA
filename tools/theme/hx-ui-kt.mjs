// gen-theme 的一部分: 锁定版本的 HX-UI 令牌与组件清单 -> 安卓 HxUiTokens.kt, HxVariants.kt
const HEADER = "由 tools/gen-theme.mjs 从 HX-UI (design/hx-ui.lock.json 锁定的版本) 生成, 请勿手改";

const camel = (s) => s.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const pascal = (s) => camel(s).replace(/^./, (c) => c.toUpperCase());
// Kotlin 标识符不能以数字开头: 2xl -> X2l
const ident = (s) => (/^\d/.test(s) ? `X${s}` : camel(s));
const ktColor = (hex) => {
  const h = hex.replace("#", "").toUpperCase();
  const a = h.length === 8 ? h.slice(6) : "FF";
  return `Color(0x${a}${h.slice(0, 6)})`;
};

function palette(name, colors) {
  const rows = Object.entries(colors).map(([k, v]) => `        ${camel(k)} = ${ktColor(v)},`);
  return `    val ${name} = HxPalette(\n${rows.join("\n")}\n    )`;
}

export function tokensKt(t, skin) {
  const s = t.skins[skin];
  if (!s) throw new Error(`HX-UI ${t.version} 没有皮肤 ${skin}`);
  const fields = Object.keys(s.light).map((k) => `    val ${camel(k)}: Color,`);
  const radius = Object.entries(t.radius).map(([k, v]) => `        val ${ident(k)} = ${v}.dp`);
  const dur = Object.entries(t.motion.duration).map(([k, v]) => `        const val ${ident(k)} = ${v}`);
  const ease = Object.entries(t.motion.easing).map(([k, v]) => `        val ${ident(k)} = CubicBezierEasing(${v.map((x) => `${x}f`).join(", ")})`);
  return [
    "package com.hengxin.hxui",
    "",
    "import androidx.compose.animation.core.CubicBezierEasing",
    "import androidx.compose.runtime.Immutable",
    "import androidx.compose.ui.graphics.Color",
    "import androidx.compose.ui.unit.dp",
    "",
    `// ${HEADER}`,
    "",
    "/** HX-UI 的一套语义色 (与 shadcn 变量同名, 驼峰)。 */",
    "@Immutable",
    "data class HxPalette(",
    ...fields,
    ")",
    "",
    `/** HX-UI ${t.version}, 皮肤 ${skin}。 */`,
    "object HxUi {",
    `    const val VERSION = "${t.version}"`,
    `    const val SKIN = "${skin}"`,
    palette("light", s.light),
    palette("dark", s.dark),
    ...(t.skins.seed ? ["    /** seed 皮肤按 HX-UI 默认 seed 推出的一套 (HxSeed.palette 在它上面换掉推导出的令牌)。 */", palette("seedLight", t.skins.seed.light), palette("seedDark", t.skins.seed.dark)] : []),
    "    object Radius {",
    ...radius,
    "    }",
    "    object Duration {",
    ...dur,
    "    }",
    "    object Easing {",
    ...ease,
    "    }",
    ...typeRows(t),
    "}",
    "",
    "/** 按 HX-UI 变量名 (不带 --) 换掉对应字段, 没给的沿用。 */",
    "fun HxPalette.withVars(v: Map<String, Color>): HxPalette = copy(",
    ...Object.keys(s.light).map((k) => `    ${camel(k)} = v["${k}"] ?: ${camel(k)},`),
    ")",
    "",
  ].join("\n");
}

const rem = (v) => {
  const m = /^(-?[\d.]+)(rem|px)?$/.exec(String(v).trim());
  if (!m) throw new Error(`不是长度: ${v}`);
  return +m[1] * (m[2] === "rem" ? 16 : 1);
};
const num = (x) => (Number.isInteger(x) ? `${x}` : `${+x.toFixed(4)}`);

function typeRows(t) {
  if (!t.type) return [];
  return [
    "    /** 字号阶 (sp, 16px = 1rem) 与字距 (em); 基准字号另见 HxType。 */",
    "    object Type {",
    ...Object.entries(t.type.size).map(([k, v]) => `        const val ${ident(k).toUpperCase()} = ${num(rem(v))}f`),
    ...Object.entries(t.type.tracking).map(([k, v]) => `        const val TRACKING_${ident(k).toUpperCase()} = ${num(parseFloat(v))}f`),
    "    }",
  ];
}

export function variantsKt(c) {
  const out = ["package com.hengxin.hxui", "", `// ${HEADER}`, "// HX-UI 新增变体时这里多出枚举值, 用到它的 when 不再穷尽, 编译就会提醒补实现。", ""];
  for (const [comp, def] of Object.entries(c.components)) {
    for (const [axis, values] of Object.entries(def)) {
      if (axis === "default") continue;
      out.push(`/** HX-UI ${comp} 的 ${axis}。 */`);
      out.push(`enum class Hx${pascal(comp)}${pascal(axis)}(val key: String) {`);
      out.push(...values.map((v) => `    ${pascal(v.replace(/^(\d)/, "X$1"))}("${v}"),`));
      out.push("}", "");
    }
  }
  return out.join("\n");
}

// HX-UI-KT 生成时读的 HX-UI 版本, 写在库里 HxUiTokens.kt 的 VERSION; Web 可以先升, 库按它自己的版本核对
export const ktHxVersion = (hxUiTokensKt) => /const val VERSION = "([^"]+)"/.exec(hxUiTokensKt)?.[1];

/** 锁文件, Web 依赖与装上的 HX-UI 是同一个版本。 */
export function lockErrors(lock, webPkg, tokens) {
  const errs = [];
  const dep = webPkg.dependencies?.["@hx/ui"] ?? "";
  if (!dep.includes(`/v${lock.version}/`)) errs.push(`design/hx-ui.lock.json 锁定 HX-UI ${lock.version}, client/web/package.json 的 @hx/ui 是 ${dep}`);
  if (tokens.version !== lock.version) errs.push(`装上的 HX-UI 是 ${tokens.version}, 锁定的是 ${lock.version}, 运行 pnpm install`);
  if (!tokens.skins[lock.skin]) errs.push(`HX-UI ${tokens.version} 没有皮肤 ${lock.skin}`);
  return errs;
}

/** Web 先升 HX-UI 时两端画面仍一致 (#498): HX-UI-KT 已有的颜色, 圆角, 动效在锁定版本里不许变, 只许新增。 */
export function ktLagErrors(kt, tokens, skin) {
  if (kt.tokens.version === tokens.version) return [];
  const errs = [];
  const same = (what, a, b) => {
    for (const [k, v] of Object.entries(a ?? {})) if (JSON.stringify(b?.[k]) !== JSON.stringify(v)) errs.push(`HX-UI ${tokens.version} 改了 HX-UI-KT (HX-UI ${kt.tokens.version}) 已有的 ${what}.${k}, 安卓会与 Web 不一致, 先给 HengXin666/HX-UI-KT 发版`);
  };
  for (const mode of ["light", "dark"]) same(`${skin}.${mode}`, kt.tokens.skins[skin]?.[mode], tokens.skins[skin]?.[mode]);
  same("radius", kt.tokens.radius, tokens.radius);
  same("duration", kt.tokens.motion.duration, tokens.motion.duration);
  same("easing", kt.tokens.motion.easing, tokens.motion.easing);
  return errs;
}
