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
    "    object Radius {",
    ...radius,
    "    }",
    "    object Duration {",
    ...dur,
    "    }",
    "    object Easing {",
    ...ease,
    "    }",
    "}",
    "",
  ].join("\n");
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

// HX-UI-KT 的令牌只认这一版 HX-UI (#1107): 升 HX-UI 先在这里改, 重新生成并对过截图, 抽成独立仓后随它发版
export const KT_HX_UI = "2.27.0";

/** 锁文件, Web 依赖与装上的 HX-UI 是同一个版本, 也是 HX-UI-KT 认的版本。 */
export function lockErrors(lock, webPkg, tokens) {
  const errs = [];
  if (lock.version !== KT_HX_UI) errs.push(`HX-UI-KT 只认 HX-UI ${KT_HX_UI}, design/hx-ui.lock.json 锁的是 ${lock.version}`);
  const dep = webPkg.dependencies?.["@hx/ui"] ?? "";
  if (!dep.includes(`/v${lock.version}/`)) errs.push(`design/hx-ui.lock.json 锁定 HX-UI ${lock.version}, client/web/package.json 的 @hx/ui 是 ${dep}`);
  if (tokens.version !== lock.version) errs.push(`装上的 HX-UI 是 ${tokens.version}, 锁定的是 ${lock.version}, 运行 pnpm install`);
  if (!tokens.skins[lock.skin]) errs.push(`HX-UI ${tokens.version} 没有皮肤 ${lock.skin}`);
  return errs;
}
