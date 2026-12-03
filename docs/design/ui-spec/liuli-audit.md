# 琉璃审计: 材质之外拼出来的玻璃 / 半透明 / 表面 (#281)

琉璃 = 一种材质 (acrylic tint 0.5, blur 18, saturate 1.6, 不描边), 各档只调 α 与模糊, 数字只在 `client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/Liuli.kt`。页面只经 Kit 件取材质。本表列出 2026-12-04 时 `hxoa/oa_1-liuli-port` 上不经材质自己拼外观的地方, 以及应换成的 Kit 件; `npm run check:kit` 的琉璃守卫报的就是 app / gallery 这几类。

## 材质与档位 (唯一来源)

| 档 `LiuliWeight` | α | 模糊 (CSS px) | 用途 (主题规则) |
| --- | --- | --- | --- |
| `Standard` | 0.5 | 18 | 停靠卡, 浮层, 内嵌卡 (liuli.css 8-15, layout.css 770-838) |
| `Pill` | 0.5 + 0.32 | 18 | 顶部胶囊 / 岛 (layout.css 24) |
| `Heavy` | 0.5 | 40 | 输入卡, 展开菜单, 抽屉 (layout.css 1308-1344) |
| `Dialog` | 0.9 | 18 | 对话框卡 (layout.css 1853) |
| `Search` | 0.92 | 28 | 搜索结果 (layout.css 873) |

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
- `WorkspaceHome.kt` `SearchCapsule` 还有 1px `edge` 描边, 与 "不描边" 不符, 交给首页 / dock 那一片。
- `Field.kt` 输入框是石墨井 (`AioaSurface.well`); 主题输入卡是 `Heavy`, 页面输入框是否换材质待定。

守卫 (`tools/check-kit.ts`): Kit 里 Haze 模糊 API 只在 `Liuli.kt` `Glass.kt` `Wallpaper.kt` `WindowGlass.kt` `LiuliInline.kt`; `acrylic.copy(...)` 只能取 `Liuli.*` / `weight.*` (气泡与剧透文件除外)。

## 页面与画廊 (待迁)


### App 页面 (`client/android/app`): 69 处 (Haze 直用 1, background + 写死透明度 42, material3 容器 12, 写死颜色 14)

| 位置 | 类别 | 换成 |
| --- | --- | --- |
| `app/src/main/java/com/hengxin/aioa/browser/BrowserScreen.kt:24` | material3 容器 | `QuickMenu` + `QuickAction` / `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/browser/BrowserScreen.kt:25` | material3 容器 | `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/browser/BrowserSitesScreen.kt:20` | material3 容器 | `QuickMenu` + `QuickAction` / `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/browser/BrowserSitesScreen.kt:21` | material3 容器 | `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/ui/ErrorNote.kt:39` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/LongMenu.kt:8` | material3 容器 | `QuickMenu` + `QuickAction` / `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/ui/LongMenu.kt:9` | material3 容器 | `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/ui/MainActivity.kt:27` | material3 容器 | 根上 `WallpaperHost` + `Aioa.colors.page`, 不要 Surface |
| `app/src/main/java/com/hengxin/aioa/ui/OverviewPulse.kt:116` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/agents/AgentAccessUi.kt:63` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `app/src/main/java/com/hengxin/aioa/ui/agents/AgentAccessUi.kt:82` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/agents/AgentsSection.kt:78` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/agents/TaskGuide.kt:139` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/bus/Dock.kt:14` | Haze 直用 | 取样源类型用 `GlassBackdrop`, 材质用 `Modifier.liuli(shape, LiuliWeight.*)` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/Avatar.kt:18` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/Avatar.kt:19` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/AvatarUploads.kt:111` | background + 写死透明度 | `Sheet` / `ConfirmDialog` 自带遮罩 (Liuli.SCRIM) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/Bundle.kt:57` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/FileCard.kt:78` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/FileCard.kt:79` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailActions.kt:143` | background + 写死透明度 | `SoftTag` / `Chip` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailBody.kt:101` | background + 写死透明度 | `SoftTag` / `Chip` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailKeyInfo.kt:59` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailKeyInfo.kt:75` | background + 写死透明度 | `SoftTag` / `Chip` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailList.kt:155` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailList.kt:168` | background + 写死透明度 | `SoftTag` / `Chip` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailList.kt:194` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MailView.kt:135` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/Markdown.kt:197` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/Markdown.kt:213` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/MentionList.kt:70` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/chat/RoomMembers.kt:15` | material3 容器 | `QuickMenu` + `QuickAction` / `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/RoomMembers.kt:16` | material3 容器 | `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/RoomMembers.kt:221` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `app/src/main/java/com/hengxin/aioa/ui/chat/SubBar.kt:70` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaAccountList.kt:127` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaAvatar.kt:60` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaAvatar.kt:62` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaAvatar.kt:130` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaHxoa.kt:204` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaSessions.kt:161` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/feed/FeedCard.kt:61` | background + 写死透明度 | `SoftTag` / `Chip` |
| `app/src/main/java/com/hengxin/aioa/ui/feed/FeedTags.kt:49` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/feed/FeedTags.kt:50` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/feed/FeedTags.kt:51` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/feed/FeedView.kt:116` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/groupinfo/GiParts.kt:87` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/groupinfo/GiParts.kt:125` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/groupinfo/GiParts.kt:162` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `app/src/main/java/com/hengxin/aioa/ui/groupinfo/GroupHead.kt:91` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `app/src/main/java/com/hengxin/aioa/ui/report/WeeklyReport.kt:245` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/report/WeeklyReport.kt:308` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/settings/DebugCharts.kt:95` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/settings/PluginAssets.kt:84` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `app/src/main/java/com/hengxin/aioa/ui/term/TermFiles.kt:18` | material3 容器 | `QuickMenu` + `QuickAction` / `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/ui/term/TermFiles.kt:19` | material3 容器 | `LiuliMenuItem` |
| `app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt:50` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt:51` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt:52` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt:53` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt:54` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt:55` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/term/TerminalDialog.kt:56` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `app/src/main/java/com/hengxin/aioa/ui/todo/TodoBoard.kt:217` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `app/src/main/java/com/hengxin/aioa/ui/todo/TodoCompact.kt:154` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/todo/TodoEdit.kt:42` | material3 容器 | Kit 缺日期选择 (待加), 外层先用 `Sheet` |
| `app/src/main/java/com/hengxin/aioa/ui/todo/TodoEdit.kt:206` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/todo/TodoEdit.kt:260` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `app/src/main/java/com/hengxin/aioa/ui/todo/TodoSheet.kt:203` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |

### 画廊 (`client/android/gallery`): 97 处 (Haze 直用 1, background + 写死透明度 38, material3 容器 5, 写死颜色 17, 旧玻璃 / 表面 API 35, 私有玻璃件 1)

| 位置 | 类别 | 换成 |
| --- | --- | --- |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatDemo.kt:40` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatDemo.kt:41` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatDemo.kt:42` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatDemo.kt:43` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatDemo.kt:44` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatDemo.kt:45` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatListV2.kt:123` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatListV2.kt:135` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatRoomDemo.kt:67` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatRoomDemo.kt:79` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatRoomDemo.kt:181` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatRoomDemo.kt:201` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ChatRoomDemo.kt:215` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:49` | Haze 直用 | 取样源类型用 `GlassBackdrop`, 材质用 `Modifier.liuli(shape, LiuliWeight.*)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:60` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:61` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:62` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:109` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:116` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:125` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:133` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:134` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:151` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:158` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:192` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:196` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:202` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:211` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:212` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:213` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:214` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:215` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:224` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:227` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:230` | background + 写死透明度 | `SoftTag` / `Chip` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:235` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GlassScreens.kt:243` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GroupInfoDemo.kt:80` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GroupInfoDemo.kt:161` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/GroupInfoDemo.kt:207` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/HomeChat.kt:77` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/HomeOverview.kt:96` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/HomeOverview.kt:235` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/HomeSpaces.kt:52` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/InventoryM3.kt:7` | material3 容器 | Kit `AlertDialog` / `ConfirmDialog` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/InventoryM3.kt:13` | material3 容器 | Kit 缺日期选择 (待加), 外层先用 `Sheet` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/InventoryM3.kt:14` | material3 容器 | `QuickMenu` + `QuickAction` / `LiuliMenuItem` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/InventoryM3.kt:15` | material3 容器 | `LiuliMenuItem` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/InventoryM3.kt:21` | material3 容器 | `Sheet` + `SheetHeader` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:72` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:74` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:82` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:84` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:87` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:90` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:97` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:101` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:118` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:123` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/LiquidDemo.kt:124` | 写死颜色 | `Aioa.colors` 令牌 (语义色 success / warning / danger) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:82` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:99` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:119` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:131` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:140` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:147` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:157` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:172` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:183` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:189` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:199` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/MaterialDemo.kt:208` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/PagesV4b.kt:113` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/ProfileDemo.kt:49` | background + 写死透明度 | `Sheet` / `ConfirmDialog` 自带遮罩 (Liuli.SCRIM) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:51` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:51` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:51` | 私有玻璃件 | `Modifier.liuli(shape, LiuliWeight.*)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:60` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:62` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:71` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:74` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:74` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:81` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:86` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:88` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:94` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:97` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:120` | 旧玻璃 / 表面 API | 已改为经 Liuli 取材质; 新代码直接 `Modifier.liuli` / Kit 件 |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:152` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RefKit.kt:159` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RoomV2Demo.kt:109` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RoomV2Demo.kt:123` | background + 写死透明度 | `Sheet` / `ConfirmDialog` 自带遮罩 (Liuli.SCRIM) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RoomV2Demo.kt:147` | background + 写死透明度 | `GlassGlyph(icon, tint)` / `GlassBox` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RoomV2Demo.kt:164` | background + 写死透明度 | Kit 件 (Card / ListGroup / GlassGlyph / SoftTag) |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RoomV2Demo.kt:194` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/RoomV2Demo.kt:220` | background + 写死透明度 | `Hairline` (缩进用 padding) 或 `HomeRow(divider = true)` |
| `gallery/src/main/kotlin/com/hengxin/aioa/gallery/TodoTreeDemo.kt:94` | background + 写死透明度 | `KitNotice` / `Card` / `ListGroup` (琉璃里自动是 liuliWash) |

`BusRoot.kt` / 画廊里的 `rememberGlassState` + `glassBackdrop` 是登记取样源, 允许, 不在表里。
