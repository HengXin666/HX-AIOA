# 主题插件 (hxTheme 1)

主题即插件: 插件经清单 `contributes.themes[]` 贡献整套配色, 用户在外观里挑。主题只是数据 (hex 色, 枚举, 钳制过的数字, 插件目录里的位图), 没有 CSS, 脚本与外链, 所以不要 `core.replace`, 启用也不弹高危确认。契约唯一真源: `protocol/src/v1/plugin-theme.ts` (类型与校验) 与 `plugin-theme-color.ts` (颜色算法); 样例 `protocol/fixtures/theme/`。

## 1. 清单

```jsonc
// plugins/<作者>.theme-nord/plugin.json (纯主题插件)
{
  "id": "hengxin666.theme-nord", "name": "Nord", "version": "1.0.0", "api": "2", "engines": { "aioa": ">=1" },
  "base": true, "kind": "theme", "readme": "README.md", "category": ["外观"],
  "contributes": { "themes": [{ "id": "hengxin666.theme-nord.nord", "file": "themes/nord.json" }] }
}
```

- `themes` 扩展点: `card: "multiple"`, `run: "client"`; 多个插件各给一批, 不互斥。每项 `id` 写 `<插件 id>.<主题 id>`, `file` 写 `themes/<主题 id>.json`, 两者对应; 每个插件至多 16 个。
- `kind: "theme"`: 纯主题插件, 只能贡献 `themes`, 不带服务端代码与 Agent。普通插件也能顺带 `themes`, 主题部分走同一校验。
- 主题运行时 id 是 `<插件 id>--<主题 id>` (`themeRuntimeId`), 所以主题 id 不能含 `--`; 插件停用即移除, 当前主题没了回到默认并提示一句。
- 旧扩展点 `core.theme.base` 保留一个版本, 清单校验提示改写成 `themes`; 之后删 (方案 R1)。
- 纯主题插件可以不写 `prompt` (没有 Agent, 放行时不读提示词); 写了照样校验是 `.md`。
- 端还没接上 (能力表 `points` 没登记 `themes`) 时, 市场 CI 对它只提示 "还没接上", 市场按缺能力显示; 端登记构建号后照常按 `engines.<端>` 拦, 主题插件要把下界升到它。
- 官方主题插件 (T1): `plugins/hengxin666.theme-{default,nord,tokyo,ocean,gruvbox,onedark,vesper,monokai}`, 每个一份深色主题, 不带 `prompt`, 颜色取各主题官方仓库的调色板 (出处写在各自 README), 默认与 Ocean Dusk 是 HX 原创。

## 2. 主题文件

```jsonc
{
  "hxTheme": 1, "id": "nord", "name": "Nord", "author": "HengXin666", "description": "北极冷色。",
  "extends": "hengxin666.theme-base--base",            // 可选: 父主题, 皮上盖皮
  "previews": { "dark": "assets/nord-dark.webp", "light": "assets/nord-light.webp" },
  "material": "flat",                                    // flat | paper | glass | relief | solid
  "fonts": { "ui": "inter", "code": "mono" },            // 只能选内置族, 不下载字体
  "tokens": { "radiusCard": 12 },                        // 可选, 数值白名单, 越界钳制
  "dark": {                                              // 必填
    "seeds": { "canvas": "#242933", "...": "14 个都要写" },
    "overrides": { "selected": "#3B4252" },              // 可选, 派生令牌白名单
    "syntax": { "keyword": "#81A1C1" },                  // 可选, 18 个代码高亮键
    "wallpaper": null                                    // 可选, 见第 4 节
  },
  "light": { "seeds": { "...": "..." } }                 // 可选; 只给 dark = 仅深色
}
```

| 字段 | 规则 |
| --- | --- |
| `seeds` | 每个模式 14 个必填: `canvas sidebar sheet card border text textMuted accent accentText link success warning danger codeBg`; 值 `#RRGGBB` 或 `#RRGGBBAA` (v1 只收 hex) |
| 语义色 | `success warning danger` 按锁定处理 (#214): 只有色相离标准 (145 / 80 / 25 度, OKLCH) 25 度以内且对 sheet 对比度 ≥ 3 才采用, 否则进该模式的 `locked` 与 `ignored`, 由宿主标准色顶上 |
| `material` | 五档材质预设, 每档一组数值令牌; 外观页 "平面 / 嵌板 / 壁纸" 是它的常用入口 |
| `tokens` | `radius radiusCard radiusControl hairline borderWidth elevationCard elevationFloat elevationPopover blurSidebar blurSurface blurOverlay noise sheetGap density motionScale`, 每项有范围, 越界钳制; `windowMaterial` `windowOpacity` 认得但 v1 忽略 |
| `overrides` | 约 40 个派生令牌 (`hover selected borderSubtle ... codeText`, 表在 `THEME_OVERRIDES`) |
| `syntax` | `comment keyword function string number constant variable punctuation operator property className tag attrName attrValue builtin regex inserted deleted`, 与 Antigravity 同名 |
| 文案 | `name` 必填, `name` / `author` ≤ 40 字, `description` ≤ 200 字, 去控制字符 |
| 大小 | 主题文件 ≤ 128KB |

`parseThemeFile(raw)` 返回 `{ theme, ignored }` 或 `{ error }`: 结构与类型错直接拒; 不认识的键, 越界钳制, 锁定的语义色, 窗口材质进 `ignored` (市场详情里列出)。

## 3. 推导与对比度

- 唯一真源在 HX-UI (`data-skin="seed"`, 方案 H1): 14 seed 加对比度系数用 `color-mix(in oklab, ...)` 推出全部 HX-UI 变量; 协议只放校验与两端都要的纯函数。
- `seedsFrom3(背景, 前景, 强调色)`: 外观页 "自定义三色" 扩成 14 seed (canvas 暗一档, card 亮一档, 次要文字从前景往背景混且在 sheet 与 card 上都 ≥ 4.5, link 取强调色色相 +30 度, 语义色按标准色相与背景明暗取)。结果样例 `protocol/fixtures/theme/seeds-from3.json`, 两端核同一份。
- `themeContrast(theme, mode)`: `text` 在 canvas / sidebar / sheet / card / selected 上, `textMuted` 在 sheet / card 上 ≥ 4.5, `accent` 对 sheet ≥ 3, `accentText` 对 accent ≥ 4.5; 半透明面先叠到 canvas (canvas 叠到壁纸遮罩色或模式底色) 上再算。官方源 CI (`check-plugins --all`) 不达标拦, 别的源只提示; 市场卡片显示不达标数 (`themePreview`)。

## 4. 壁纸与资源

- `wallpaper: { region: window | sidebar | sheet, src: "assets/x.webp", fit: cover | contain | tile, position, opacity 0..1, blur 0..40, overlay, overlayOpacity 0..1 }`, 每个模式一份, 可为 null。
- 只收插件目录 `assets/` 下的 png / webp / jpeg, ≤ 600KB, 宽 ≤ 2560 (`wallAssetError`); v1 不收 SVG 与视频。
- 走现有资源代理 `GET /api/v1/plugin-asset/{id}/{version}/{sha}/{file}`: 建索引时算 sha256, `resolveThemeAssets` 按索引的 `assets` 表换成代理地址, 缺 sha256 的列进 `missing`, 客户端当没给。

## 5. 服务端分发 (S1)

- 建索引 (`pnpm run build:index`) 把清单 `themes` 指向的主题文件原样内嵌进 `index.json` 条目的 `themeFiles` (`themes/<主题 id>.json` -> 内容), 预览图与壁纸并进条目的 `assets` 算 sha256; 市场 CI 核内嵌与目录一致。
- 市场列表与详情: 服务端从内嵌原文再跑一次 `parseThemeFile`, 条目带 `themes: ThemeShown[]` (`themePreview` 加 `previewUrls`, 只给登记了 sha256 的图); 解析不过的不出; 内嵌原文与 `themeFiles` 不下发。解析结果只在内存按条目记住, 不另落库。
- 放行: 快照里存主题文件原文 (`themeFiles`) 与主题图片的 sha256 (`themeAssets`), 先用同版本索引内嵌的, 没内嵌的 (没重建索引的第三方源) 才按文件读一次; 任一主题文件解析不过就不放行。
- 启用后: `GET /api/v1/plugin-contrib/themes` 的每一项在原贡献上补 `runtimeId` `theme` (解析后的 `HxTheme`) `assets` (`resolveThemeAssets`: 预览图与壁纸的代理地址, 缺 sha256 的进 `missing`) `ignored`; 这条读本来就走 Worker 边缘缓存 (#2140), 不进 DO。
- 资源代理 `GET /api/v1/plugin-asset/...`: 市场当前版本登记的图, 或已装版本快照里的主题图都放行 (市场升了版本, 已装主题照样拿得到); 主题壁纸按 `WALL_MAX_BYTES` 拉, 其余按截图上限; 仍是版本 + sha256 的 URL, 边缘缓存一年, 不写 DO。
- 内核不为主题特判: `themes` 是 multiple, 多个插件同时启用都生效, 不进单选裁决与 `choose`。

## 6. 运行时 (后续 PR)

合成顺序 (两端同): HX-UI seed 皮肤 -> `core:` 默认 seed -> 选中主题 (含 `extends` 链) -> 用户 tweak -> 无障碍保护 (减少透明度时 blur 0, 面不透明; 减少动效时 motionScale 0)。由切点 `ui.theme.resolve` / `ui.theme.apply` 承载 (方案 P2 登记, `docs/design/aop.md`); 本契约的解析结果是 `ui.theme.resolve` 入参里的 `catalog`。两端渲染见 W1 / A1。
