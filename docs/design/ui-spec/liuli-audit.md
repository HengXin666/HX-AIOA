# 琉璃审计: 材质之外拼出来的玻璃 / 半透明 / 表面 (#281)

琉璃 = 一种材质 (acrylic tint 0.34, blur 18, saturate 1.8, 不描边; 比主题通透, 偏离见 liuli.md 第 5 节), 各档只调 α 与模糊, 数字只在 HX-UI-KT 仓 (#1107) 的 `hx-ui-kt/src/commonMain/kotlin/com/hengxin/hxui/Liuli.kt`。页面只经 Kit 件取材质。弹出物用哪一档只在 `OverlayTier` (`Overlay.kt`)。本文记材质收口到 `Liuli.kt` 的经过与守卫现状 (`pnpm run check:kit` 的琉璃守卫)。

## 材质与档位 (唯一来源)

| 档 `LiuliWeight` | α | 模糊 (CSS px) | 用途 (主题规则) |
| --- | --- | --- | --- |
| `Standard` | 0.34 | 18 | 停靠卡, 浮层, 内嵌卡 (liuli.css 8-15, layout.css 770-838) |
| `Pill` | 0.34 + 0.16 | 18 | 顶部胶囊 / 岛 (layout.css 24) |
| `Heavy` | 0.34 | 40 | 输入卡, 展开菜单, 抽屉 (layout.css 1308-1344) |
| `Dialog` | 0.74 | 18 | 对话框卡 (layout.css 1853) |
| `Search` | 0.78 | 28 | 搜索结果 (layout.css 873) |

入口: `Modifier.liuli(shape, weight)` (有取样源模糊, 没有退化不透明), `Modifier.liuliWash(shape, weight)` (不模糊的薄涂, 玻璃上的内嵌件), `Modifier.liuliShadow(shape, float, glow)`, 常量 `Liuli.*` (遮罩, 薄涂 `TOOL_WASH` / `PIN_WASH`, 壁纸面 `WALL_*`, 着色玻璃 `TINTED`)。取样源类型 `GlassBackdrop`, 分隔线 `Hairline`。

## Kit 内部 (本 PR 已收口)

| 位置 | 原来 | 现在 |
| --- | --- | --- |
| `Glass.kt` `Modifier.glass` | Haze 液态玻璃, 自带镜面 / 亮边 / 洗色数字与 `Color(0xFF1C1C1E)` | 经 `liuli(SquircleShape(radius), GlassWeight.liuli)`; Clear / Regular -> Standard, Thick -> Heavy; 去掉 `haze-glass` 依赖 |
| `Material.kt` `aioaOverlay` | 投影 + `glass(Thick)` + `AioaSurface.overlay` g2 70% 洗色 | 有取样源: `liuliShadow(float) + liuli(Standard)`; 没有: 石墨板 + 投影 (不变); 删 `AioaSurface.overlay` |
| `Card.kt` 琉璃分支 | `background(acrylic.copy(alpha = LiuliWeight.Standard.alpha))` | `liuliWash(圆角 10)` |
| `HomeBlocks.kt` `slab` | 只有石墨板 / 浅色两支 | `LocalLiuli` 里是 `liuliWash`: ListGroup, MetaGroup, HomeSection, KitBlock, KitRowGroup, StatTile, DataCard, ChatApproval 跟着变琉璃 |
| `HomeBlocks.kt` `overlaySkin` | T4 石墨 | `LocalLiuli` 里是琉璃浮层 (`liuliShadow(float) + liuli`) |
| `HxButton.kt` `LIULI_TOOL_ALPHA` 0.45 | 私有常量 | `Liuli.TOOL_WASH` |
| `ConvList.kt` `PIN_SURFACE` 0.28 | 私有常量 | `Liuli.PIN_WASH` |
| `HomeShell.kt` `SCRIM_ALPHA` 0.32 | 与 `Liuli.SCRIM` 重复 | `Liuli.SCRIM` |
| `Wallpaper.kt` 壁纸面 0.55 / 0.6 / 0.35 | 私有常量 | `Liuli.WALL_SURFACE` / `WALL_SURFACE_ALT` / `WALL_SIDEBAR` |

Kit 里留下的, 不算材质:

- `Material.kt` 的 `AioaSurface` 石墨档 (slab, well, raised, lit, glass 白 7% 图标块) 是不透明控件面 (material.md 第 3~4 节), 只在非琉璃页面用; 琉璃页面由 `slab` / `overlaySkin` 换成材质。`GlassGlyph` / `Tabs` 轨 / `Chip` 的白 7% 底与主题图标块对不上的, 留给后续 (未在主题里找到对应规则)。
- `LiuliChat.kt` 气泡 (acrylic 0.86) 不是玻璃 (用户: 气泡不是琉璃材质), `LiuliInline.kt` 剧透的内容模糊 (motion 不是材质)。
- `Field.kt` 输入框是石墨井 (`AioaSurface.well`); 主题输入卡是 `Heavy`, 页面输入框是否换材质待定。

守卫 (`tools/check-kit.ts`): Kit 里 Haze 模糊 API 只在 `Liuli.kt` `Glass.kt` `Wallpaper.kt` `WindowGlass.kt` `LiuliInline.kt`; `acrylic.copy(...)` 只能取 `Liuli.*` / `weight.*` (气泡与剧透文件除外)。

## 页面与画廊 (已迁完)

2026-12-04 `main` 上 `pnpm run check:kit` 的琉璃守卫在 app (`client/android/app/src/main/java`) 与画廊 (`client/android/gallery/src`) 报 0 处, Kit 里的模糊 / acrylic 守卫也是 0 处; 守卫是硬错误, 新代码不能再引入这四类 (Haze 直用, `background(色.copy(alpha))`, material3 容器, `Color(0x…)`)。原先的 69 (app) + 97 (画廊) 处已全部换成 Kit 件, 逐行表删掉, 历史见 #281 的 PR。

`BusRoot.kt` / 画廊里的 `rememberGlassState` + `glassBackdrop` 是登记取样源, 允许。

另一把棘轮 (页面写死颜色 / 字号 / 数字圆角, `design/ui-debt.json`) 照旧按文件只减不增: 2026-12-04 `check:kit` 报两端存量 486 处。

## 收尾 (#281)

- `GlyphBox` (原 `HomeBlocks.kt`, 现在 HX-UI-KT `Blocks.kt`) 与 `GlassBox` 一致: `LocalLiuli` 里是 `liuliWash`, 深色玻璃, 浅色浅底; `Glyph` 跟着变。
- 不用机器人图标当头像 (红线): 邮件转发选群 (`MailActions.kt`) 有 Agent 的群用 `sparkles`; 画廊与截图测试里代表 Agent 的芯片 / 托盘 / 行首图标同样换成 `sparkles`。导航, 菜单, 状态格里的 `bot` 不代表人, 保留; 空间图标选择器里 `bot` 是用户可选项, 保留。
- `ChatThread` 只按一份快照 (`source.toList()` 去重) 按下标排, 分组与时间分隔取 `getOrElse` / `getOrNull`, 不再拿 `msgs.indexOf(m)` 取下标 (#300 已改, 本次复核; 余下的 `indexOf` 只算入场动画顺序, 取不到是 -1 就不播)。

## 还没做

- `GlassGlyph` / `Tabs` 轨 / `Chip` 在非琉璃页面的白 7% 底, 主题里没有对应规则。
- `Field.kt` 输入框是否换 `Heavy` 材质待定。
