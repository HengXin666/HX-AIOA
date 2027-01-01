// gen-theme 的一部分: design/theme.json -> docs/api/theme.md (主题契约, tone 表, 两端色值, 给插件作者与两端)
import { MODES, compareRows } from "./compare.mjs";
import { seedDoc } from "./seed.mjs";

const entries = (o) => Object.entries(o).filter(([k]) => !k.startsWith("$"));
const code = (xs) => xs.map((x) => `\`${x}\``).join(" ");
const row = (cells) => `| ${cells.join(" | ")} |`;
const MODE_ZH = { light: "浅", dark: "深" };
const table = (head, rows) => [row(head), row(head.map(() => "---")), ...rows.map(row)];

export function themeDoc(theme, hx) {
  const locked = new Set(theme.locked.tokens);
  const semantic = new Set(entries(theme.tokens).map(([t]) => t));
  const legacy = entries(theme.legacy);
  const tones = theme.tones;
  return [
    "# 主题令牌与主题插件契约",
    "",
    `> 由 \`tools/gen-theme.mjs\` 从 \`design/theme.json\` 生成, 请勿手改; \`pnpm run check:theme\` 核对是否最新。HX-UI ${hx.tokens.version}, 皮肤 \`${hx.lock.skin}\` (\`design/hx-ui.lock.json\`; ${hx.kt.tokens.version === hx.tokens.version ? "两端同一版本" : `安卓经 HX-UI-KT 读 ${hx.kt.tokens.version}, 已有令牌两端同值`})`,
    "",
    "## 规则",
    "",
    "- 插件不能指定颜色, 只能给 tone: 插件界面 (`views`) 的节点只有 `tone` 字段 (`VIEW_TONES`), 没有颜色字段, 两端按下面的 tone 表落到语义令牌",
    "- 只有主题插件 (`core.theme.base`, 需要 `core.replace` 权限) 能换颜色, 而且只能写下表 \"主题插件可写\" 的令牌, 值是 `#RRGGBB` 或 `#RRGGBBAA`; 语义色锁定",
    "- 合成顺序两端相同: HX-UI 皮肤 -> AIOA 覆盖 (`design/theme.json`) -> 主题插件 -> 用户外观 (强调色, 圆角, 紧凑); 一层只给了 `accent` 没给 `onAccent` 时, 字色取对比度更高的那个",
    "",
    "## 语义令牌",
    "",
    ...table(
      ["令牌", "含义", "Web 变量", "安卓 AioaColors", "主题插件可写"],
      entries(theme.tokens).map(([t, zh]) => [`\`${t}\``, zh, code(theme.web.vars[t]), `\`${theme.android.fields[t]}\``, locked.has(t) ? "否 (锁定)" : "是"]),
    ),
    "",
    "## 主题插件契约 1.1",
    "",
    "`core.theme.base` 贡献的 `light` / `dark` 写语义令牌名 (上表可写的那些)。契约 1.0 的名字作为别名照常可用, 展开规则如下; 不是语义令牌名的旧名保留一个版本后废弃, `pnpm run check:plugins` 会提示改写。同一份里旧名与语义名都写时, 语义名为准",
    "",
    ...table(
      ["1.0 的名字", "落到的语义令牌", "状态"],
      legacy.map(([k, v]) => [`\`${k}\``, code(v), semantic.has(k) ? "同名" : "废弃, 改写右边的名字"]),
    ),
    "",
    "只认 1.0 名字的旧客户端会忽略 1.1 新增的名字, 那几项沿用默认主题",
    "",
    "```json",
    '"contributes": { "core.theme.base": [{ "id": "a.ocean.theme", "title": "海蓝", "light": { "accent": "#1E6FD9" }, "dark": { "accent": "#7DB3FF", "background": "#0B1320", "card": "#14202E" } }] }',
    "```",
    "",
    "## tone 表",
    "",
    "插件界面与 AIOA Kit 的 `tone` (两端渲染器读同一份生成物: Web `client/web/src/ui/kit/tone.gen.ts`, 安卓 `ThemeTokens.kt` 的 `KitTone`)",
    "",
    ...table(
      ["tone", "文字", "圆点", "Web alert / badge / bar 变体"],
      entries(tones.kit).map(([k, v]) => [`\`${k}\``, v.text === null ? "不着色" : `\`${v.text}\``, `\`${tones.palette[v.dot]}\``, `${v.alert} / ${v.badge} / ${v.bar}`]),
    ),
    "",
    `${tones.series.$comment}, 依次是 ${tones.series.order.map((t) => `\`${tones.palette[t]}\``).join(" -> ")}`,
    "",
    `## 两端色值 (皮肤 \`${hx.lock.skin}\`)`,
    "",
    "安卓默认主题 (`Minimal`) 与 Web 同皮肤同明暗的语义令牌; 不同的都写明原因 (`design/theme.json` 的 `compare.reasons`), 没写原因的不同 `check:theme` 报错。色板截图: `node tools/theme/palette-shot.mjs` (Web), 安卓 `ThemePaletteShotTest`",
    "",
    ...table(
      ["令牌", ...MODES.flatMap((m) => [`Web ${MODE_ZH[m]}`, `安卓 ${MODE_ZH[m]}`]), "不同的原因"],
      compareRows(theme, hx.tokens, hx.lock.skin).map((r) => [
        `\`${r.token}\``,
        ...MODES.flatMap((m) => [r[m].web, r[m].same ? "同" : r[m].android]),
        MODES.filter((m) => r[m].reason).map((m) => `${MODE_ZH[m]}: ${r[m].reason}`).join("; "),
      ]),
    ),
    "",
    ...seedDoc(theme, hx.tokens),
    "## 用户外观",
    "",
    `- 强调色可选: ${code(theme.appearance.accents)}, 不选用皮肤自己的`,
    `- 圆角可选: ${theme.appearance.radius.join(", ")}; 默认 ${theme.appearance.radiusDefault} (两端同值: Web 取 HX-UI \`--radius\`, 安卓 \`APPEARANCE_RADIUS_DEFAULT\`; 不同要写 \`compare.reasons.radius.default\`, \`check:theme\` 核对)`,
    `- 紧凑: Web 间距 \`${theme.appearance.compactSpacing}\``,
    "",
  ].join("\n");
}
