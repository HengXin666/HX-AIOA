# 琉璃 (安卓): qqnt-liuli-theme 1:1 移植

> issue #275。准绳是 qqnt-liuli-theme main 分支 (SnowLora 版) 的**有效**规则: CSS 后加载的 `layout.css` / `lists.css` 覆盖 `liuli.css` / `input-bar.css` 里的旧配方, 旧配方是死规则, 不抄。数值后面括号里是主题的文件与行。

## 1. 用户定下的范围 (2026-12-04)

- 具体 UI 用 qqnt-liuli-theme, 1:1 移植, 不许偏差; "直接用他们的"。
- 只做暗色, 不做亮色。
- 设置项 (opacity, blur, 配色角色) 写死主题默认值, 不做设置页。
- 品牌微光照主题保留, 别处不加。
- 主题比安卓触控规范小的地方 (行高 26 / 34) 保留 48dp。

## 2. 材质

只有一种玻璃: `acrylic x opacity` + 噪点 (slope 0.045) + `blur(18px) saturate(1.8)`, 不描边 (layout.css 27)。按用途只调 α 与模糊, 对应 `LiuliWeight`。α 与饱和比主题更通透, 是用户要的偏离 (第 5 节):

| 档 | α | 模糊 | 用在 | 主题 α |
| --- | --- | --- | --- | --- |
| Standard | 0.34 | 18 | 停靠卡, 浮层 (弹层, 菜单, toast) | 0.5 (liuli.css 8-15, layout.css 770-838) |
| Pill | 0.5 (底 + 0.16) | 18 | 浮在内容上的胶囊 (首页三个岛) | 0.82 (layout.css 24, 220-235) |
| Heavy | 0.34 | 40 | 输入卡, 抽屉, 通话条 | 0.5 (layout.css 1308-1344) |
| Dialog | 0.74 | 18 | 对话框卡 | 0.9 (layout.css 1853-1859) |
| Search | 0.78 | 28 | 搜索结果 | 0.92 (layout.css 873-876) |

- 字清楚的下限 `liuliFloor`: 有模糊时实际 α = max(档位 α, 这张壁纸的下限)。下限 = 让玻璃主字 (on-glass 1) 对压暗 + 饱和后最亮的一块底有 4.5:1 的最小 α (壁纸缩到 32x32 求, 按壁纸缓存)。默认暗壁纸下限低于各档, 档位原样; 亮的暖色壁纸下限 0.49, Standard / Heavy 自动加厚到 0.49。`LiuliContrastTest` 守着两张内置壁纸上每一档: 主字 >= 4.5, 次字 >= 3, 数字写到 `ui/build/outputs/liuli-contrast.txt`。

- `acrylic` = 主色叠进中性色调 12, 8% (index.js 315); 旧的 acrylic-high 0.94 + blur 28 / saturate 1.8 (liuli.css 390-400) 已被覆盖, 不用。
- 投影 (`liuliShadow`): 停靠卡 = 品牌微光 0 0 10 brand 0.15 + `0 2 10 黑 0.24`; 浮层 = 微光 + `0 8 28 黑 0.28`; 胶囊只有 `0 2 10 黑 0.24`, 不带微光 (index.js 1029-1045, layout.css 29-30, 779)。
- 品牌微光只在: 停靠卡, 浮层, 未读角标 (0 0 8 brand 0.5, lists.css 80-84), 选中行 (0 6 16 -6 选中色 0.6, lists.css 278-291), 输入卡聚焦 (1px brand 0.28 + 18px brand 0.215, motion.css 174-187)。未读左缘光条不做。
- 遮罩: 弹层 0.32 (layout.css 993), 对话框 0.36 (layout.css 1850)。
- 取样源: 玻璃看见的是它身后的一切 (CSS backdrop-filter)。首页列表登记在壁纸的同一个取样源上, 层 `CONTENT_LAYER` (壁纸是 0): 岛不在任何层里, 看得见壁纸 + 列表; 列表里的玻璃件 (搜索框, 进行中条) 只看得见壁纸。取样源里没有壁纸时, 模糊到的是透明像素, 只剩 `Liuli.base` 黑底, 岛就成了实心黑块 (#278 修过一次)。
- 不是玻璃的: 气泡 (不模糊), 聊天标题栏与正文 (透明, 壁纸直接透出)。玻璃只挂最外层, 卡里的件打透。

## 3. 配色 (暗色)

壁纸 64x64 取源色, MCU 旧版 Scheme (CorePalette), `LiuliPalette` 映射到 `Aioa.colors`:

| 令牌 | 来源 | 用在 |
| --- | --- | --- |
| accent / onAccent | a1 80 / 20 | 链接, 发送键, 角标, 选中行, 微光 |
| primaryContainer / on | a1 30 / 90 | 分段选中, 自己的气泡 |
| secondaryContainer / on | a2 30 / 90 | 管理员标签 |
| tertiary | a3 80 | 名字, 自己气泡里的链接 |
| tertiaryContainer / on | a3 30 / 90 | 群主标签, @我 |
| text / textSecondary / textTertiary | n1 90 / n2 80 / n2 66 | 玻璃上的三档字 (on-glass 1 / 2 / 3) |
| surfaceHigh | n1 17 | 时间分隔胶囊 |
| acrylic | 见上 | 所有玻璃 |

## 4. 组件

| 件 | 值 |
| --- | --- |
| 会话行 `ConvRow` | 圆角 12, 外边距 0 6, 按下 brand 8% 160ms; 名 14 / 500 (未读 600), 摘要 12 on-glass-2, 时间 11 on-glass-3; 群头像圆角 12 方, 好友圆 (`convAvatarShape`); 选中: 选中色实底 + 顶部 10% 高光 + 1px 白 10% 内描边 + 选中色投影, 字按 WCAG 4.5 挑 (index.js 1047-1100) |
| 置顶组 `PinFold` | 标题 "置顶 · N", 左 12, 12 / 600; 底板 acrylic 28% + brand 9% |
| 聊天标题 | 无材质, 16 / 500, 人数写 "(N)" |
| 气泡 | 头像 32, 间距 8 (尾巴在里面); 正文 14 / 行高 1.45; 对方 acrylic 0.86, 自己 primaryContainer; 投影 0 1 2 黑 0.16; 头像在上 (bubbles.css avatar-position top): 组首与单条画头像, 同组后几条缩进到同一列; 圆角 16 / 6 / 0, 组首与单条靠头像的上角 0 + 上下翻转的 10x17 尾巴; 气泡里只有正文 |
| 名字行 | TIM "名称与标签置于气泡外" (bubbles.css 1139-1150): 连发组首条的气泡上方单独一行, 在头像右边与头像顶端对齐 (QQ / 微信 / Discord 同款), 左缘对齐气泡左缘, 下边距 4, 单行截断; 名字 12 / 500 tertiary, 身份标签同排; 自己的消息与单聊不写名字 |
| 身份标签 | 群主 tertiaryContainer, 管理员 secondaryContainer, 其余 brand 18% 底 brand 字; 高 15, 字 10 |
| 时间分隔, 系统提示 | surfaceHigh 胶囊 + on-glass-2 |
| 输入卡 `ChatComposer` | 一张卡: 左右 10, 圆角 14, 单行 44, Heavy, card-shadow, 无内框; 编辑器 14; 圆钮 28, 发送 30 brand 0.92 |
| "更多" 菜单 | 贴 + 向上弹出, 距卡 8, 宽 176-260, 内边距 6, 行距 2; 行圆角 10, 按下 brand 12%, 图标 18 + 字 13; 浮层材质 + card-shadow; pop-in, 各行 tool-in 错落 20ms |
| 弹层 `Sheet`, 对话框 `AlertDialog` | 圆角 14, 浮层材质 (对话框 Dialog 档), 遮罩 0.32 / 0.36, pop-in 220ms 从下 6px 缩 0.96, 收回 120ms |
| toast, 长按菜单, 回到底部 | 浮层材质 + 浮层投影 |

## 5. 没有照搬的

偏离主题的数值 (都只在 `Liuli.kt`):

| 项 | 主题 | 我们 | 原因 |
| --- | --- | --- | --- |
| 材质底 α (Standard / Heavy) | 0.5 | 0.34 | 用户 2026-12-04: "你这个通透的话, 还可以再变一下吧, 感觉可以再透一点。" 0.5 的卡和 0.82 的岛几乎看不见壁纸 |
| 胶囊抬高 (Pill) | +0.32 (0.82) | +0.16 (0.5) | 同上, 岛要看得见壁纸 |
| Dialog / Search | 0.9 / 0.92 | 0.74 / 0.78 | 同上, 保持比 Standard 实一截 |
| 饱和 | 1.6 | 1.8 | 底变薄后透出的壁纸不发灰 |
| 亮壁纸加厚 | 无 | `liuliFloor` 按壁纸抬到主字 4.5:1 | 薄底在亮壁纸上字看不清; 暗壁纸不受影响 |


- 亮色整套, 设置项, 只在桌面有的件 (窗口按钮胶囊, 拖动区, 滚动条); 鼠标悬停在手机上换成按下态。
- 行高: 主题菜单行 34, 分段 26; 安卓保留 48 / 32。
- 无壁纸时的底: 主题纯黑, 我们沿用 `Liuli.base` (#0B0B0B), 因为它也是非琉璃深色页的底。
- 标题栏的字影 (暗色 0 1 3 黑 0.55): `Text` 还没有字影参数。

## 6. 与 #268 (琉璃引擎) 的关系

#268 的 `liuli-engine.md` §1.5 / §3 把 "浮层 = acrylic-high 0.94 + blur 28 saturate 1.8" 当成有效规则, 主题 main 里它已被 layout.css 770-838 覆盖, 以本文第 2 节为准。按身后背景逐件算字色是我们的扩展, 主题只对选中行挑字色, 本次不做。
