# 琉璃引擎: 控件按身后背景计算外观 (#262 草稿)

源码: Q = qqnt-liuli-theme, D = dsh-liuli-ui-enhance。安卓实现: `kit/LiuliEngine.kt` (纯算法), `kit/LiuliSurface.kt` (Compose 层)。

## 1. 源码里 "随背景计算" 实际是什么 (结论)

1. 每块玻璃 = `backdrop-filter: blur(σ) saturate(s)` 取它身后的真实像素, 再叠 `rgba(acrylic, α)` + 噪声 (Q assets/liuli.css 21-22, 59-62, 142-147; D style-guide.md 5.1/5.2)。控件看起来随背景变, 主要来自这一步: 每块玻璃显示的是自己那片区域的模糊 + 加饱和的壁纸。
2. 叠色 acrylic 由壁纸取色派生: 64x64 缩图挑 score = chroma - |l-128| x 0.4 最高的一格 (Q renderer/index.js 137-165, 207-215), MCU 派生, acrylic = alphaComposite(primary, neutral tone 12, 0.08) (index.js 226-247, 315)。
3. 字色按 WCAG 对比度挑: 两个候选 (玻璃字色 / 实底上的字色) 取对比高者, 不到 4.5 换黑或白; 辅助字从 84% / 76% 混入底色逐步加重到够 4.5 (index.js 1047-1095)。源码只对选中行做, 底色用 "选中色 x 浓度 + 侧栏亚克力" 估算。
4. 壁纸亮度: 48x48 缩图求平均 Y (index.js 5392-5411), `llModeContrast` 估算 "玻璃 x 不透明度 + 压暗后的壁纸" 与正文的对比 (5413-5420); 低于 4.5 且换模式能好 1.5 倍时只 **提示用户换明暗** (5451), 不自动改。
5. 不透明度, 描边, 阴影在源码里是固定值 (设置项), 不按区域计算: material 0.5 (暗), 胶囊 min(0.92, 0.5+0.32) (Q layout.css 24), 弹层 acrylic-high 0.94 + blur 28 saturate 1.8 (liuli.css 394-397), 阴影 0 2 10 / 0 8 28 rgba(0,0,0, 0.6x0.4 / 0.6x0.47) (index.js 1029-1044, 默认 shadow 0.6 在 905), 卡片描边已关 (layout.css 25-28)。
6. 嵌套: 玻璃只挂最外层承载层, 内层打透 (liuli.css 1-17 注释, 152-181); D 里子控件不再重新取样, 保留自己的叠色 / 噪声 / 描边 / 对比 (settings-menu-material.ts 95-98), 子容器比父卡实一档 +0.15 (style-guide 6.2.4)。
7. 每区域明暗自适应: 源码没有。直接压壁纸的字加 text-shadow 0 1 2 rgba(0,0,0,.4) (liuli.css 聊天区段), 亮色用浅色光晕。
8. 压暗: rgba(veil, dim), 暗色 veil 黑, dim 0.18 (integration.css 109, index.js 907)。噪声 feFuncA slope 0.045 (liuli.css 43, D liuli-css.ts 36)。

## 2. 安卓算法 (每个控件)

1. 根 (`WallpaperHost` / `DialogBackdrop`) 建 `LiuliField`: 壁纸按 ContentScale.Crop 映射到根, 预缩到 96 像素内, 三通道积分图; 任一矩形平均色 O(1), 再叠压暗色。
2. 控件 `onGloballyPositioned` 量出根坐标矩形; 自己取样的件把矩形外扩模糊半径 σ x density。
3. 身后色 behind: 根 = 壁纸平均 (`LiuliRoot.behind` 还把覆盖到这里的承载层 `LiuliPane` 按面积比例合成进去); 父是玻璃 = 父的合成色 (父叠色盖在父身后之上)。
4. 自己取样的件先 CSS saturate(s) 矩阵 (Filter Effects feColorMatrix), 再 estimate = tint x α + under x (1-α)。
5. 字色 ink = readableInk(estimate, onGlass, on-实底) (index.js 1077-1081); ink2 / ink3 先用调色板 on-glass-2 / -3, 不够 4.5 再 supportingInk(0.84 / 0.76) (1085-1093)。经 `LiuliContent` 改写子树的 `Aioa.colors.text/textSecondary/textTertiary`, 所以控件里的 Text / Icon 不用改调用就跟着变。
6. 画法: 自己取样且有 Haze 源 -> 真模糊 cssBlur(σ) + 饱和 + 叠色 + 噪声, Haze 在 31 以下用 fallback = 算出的不透明 estimate; 在 Dialog 窗口里模糊由 WindowGlass 做, 只铺叠色; 嵌套件只铺叠色 (α+0.15, 上限 0.92)。
7. 引擎开关: `LocalLiuliBehind != null` (有壁纸) 即开, 控件不用手动开; 删除了旧的 `LocalLiuli` 与 `LiuliWeight` / `Modifier.liuli(shape, weight)` 调色板路径。

## 3. 配方表 (LiuliRecipes)

| 件 | 叠色 | α | 取样 | 描边 | 投影 | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| pane 承载层 (会话列表) | acrylic | 0.50 | 18 / 1.6 | - | card | liuli.css 142-147, 59 |
| pill 岛 | acrylic | 0.82 | 18 / 1.6 | - | card | layout.css 24 |
| float 弹层 / 对话框 | acrylic-high | 0.94 | 28 / 1.8 | - | float | liuli.css 394-397 |
| card 内嵌卡 / 图标块 / ListGroup | acrylic | 0.50 (+0.15 嵌套) | 18 / 1.6 | - | - | style-guide 6.2.2, 6.2.4 |
| field 输入 / 搜索 | acrylic | 0.45 | 18 / 1.6 | border-l2 | - | style-guide 6.4 |
| tool 次要按钮 / Chip 未选 | acrylic | 0.45 | - | border-l2 | - | style-guide 6.1.3 |
| control 开关关 | control (bg3) | 0.82 | - | border-l2 | - | settings-menu-material.ts 81-84, liuli-palette.ts bg3 |
| track 分段底板 | on-glass | 0.08 | - | - | - | panel.css 581-611 |
| brand 主按钮 / 未读 / 开关开 | primary | 1 | - | - | - | style-guide 6.1.5, layout.css 1875 |
| selected 分段选中 / 当前工作区 | primaryContainer | 1 | - | - | - | panel.css .liuli-seg__item |
| row 行 / 幽灵按钮 / 菜单项 / 顶栏 | 不铺 | 0 | - | - | - | liuli.css 215-221 |

状态底: 行按下白 7% (liuli.css 50, 215-216), 菜单项 brand 14% (layout.css 1029), 聚焦 brand 70% 边 + 3px brand 12% (style-guide 6.4)。

## 4. 已接入的 kit 控件

HxButton (全部变体), Field, SearchCapsule, Card, ListGroup, GlassBox / GlassGlyph, ConvRow + ConvAvatar, WsRow / WsLeafRow, LiuliMenuItem, LiuliSeg, LiuliBadge, FlatSwitch, Chip, IslandDock 三岛, Sheet / SheetSurface, ConfirmDialog, ActivityFold, HomeTopBar, LetterFace; 新件 LiuliPane。

## 5. 与源码 / 红线的差异

- 源码字色只对选中行按对比度挑; 这里推广到每个控件 (用户要求 "文字与图标对比色随背景"), 用的是同一个函数。
- 源码不按区域改不透明度 / 描边 / 阴影; 这里也没改 (没有出处, 不发明)。
- 源码的 glow-brand (0 0 10 brand 0.15) 与未读光晕 / 光条按用户红线删掉。
- 浮在承载层上的件只认得登记过的承载层 (LiuliPane), 不认得任意内容 (如列表里的头像)。
- 无壁纸时深色底沿用仓库 #0B0B0B (源码 #000)。

## 6. 未完成

- 验收截图 (3 张差异壁纸 x 首页 / 新建 / 切换树) 与视频帧对比没出; 候选壁纸在 /workspace/work/liuli-walls/ (picsum, Unsplash 许可)。
- 只跑过 `:ui:compileTestKotlinDesktop` (通过); 截图测试, app 编译, CI 未跑。
- kit 其余件 (Capsule toast, Tabs, CountChip, ChatBubble, Material.aioaSurface 的液态玻璃路径) 未接入。
