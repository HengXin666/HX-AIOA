# 流光着色 (glow)

什么时候读: 想让一块内容 "亮一下" 或 "活起来" (扫光, 流光, shimmer, 彩色高光, 混合模式着色), 或要给某个动作一个光效确认。

主人原话 (#577): "无论是手机端还是 Web 端, 我都希望有这种特效, 并把它作为通用模板。不要给某个地方做特化, 我希望它是真正被复用的。" 参考效果是 kippe07 的推文: 渐变光层叠在深色 logo 与字上, `mix-blend-mode: lighten`, 深色部分染上渐变色, 白底不变。

## 规则

1. 光效只有一个件: Web `<KitGlow>`, 安卓 `KitGlow { }` / `Modifier.kitGlow(..)`。页面与别的件不写混合模式, 不自造 shimmer / sheen / 扫光动画, 不用 HX-UI 的 shimmer 按钮; `tools/check-glow.ts` (`pnpm run check:kit`) 守。
2. 画法: 一道宽为内容 0.6 的柔边光带从左扫到右; 浅色主题用 lighten (深色的字与图标染色, 浅色底不变), 深色主题用 darken (浅色的字与图标染色, 深色底不变)。
3. 颜色只取令牌 `info` -> `chart4` -> `chart3` (tone 的 primary / accent / amber), 主题插件 (`core.theme.base`) 改这三个令牌就换光的颜色; 页面不传颜色。
4. 时长同 [presence.md](../presence.md) 的 `R.sheen`: 扫 1600ms, 循环时停 600ms; 页面不传速度。
5. 只开触发方式: `always` 常驻循环, `hover` 指针停留 (安卓是按住) 时循环, `once` 每当 `play` 变大扫一次 (0 不扫)。
6. 系统减弱动态效果 (Web `prefers-reduced-motion`, 安卓 `LocalReduceMotion`) 时不出光, 内容照常显示; 光效从不承载信息, 反馈仍靠文字与图标 (如复制的对勾与 toast)。
7. 一屏最多一处常驻 (计入 presence.md 的驻扎预算); once 与 hover 不计。
8. 光与件下面已经画好的东西混合: 放在不透明的底上 (卡片, 页面, 胶囊); 圆角内容由调用方给圆角 (Web `className="rounded-full"`, 安卓先 `clip(shape)` 再 `kitGlow`)。

## 件

| | Web (`client/web/src/ui/kit/glow.tsx`, 样式 `index.css` 的 `.aioa-glow`) | 安卓 (`kit/KitGlow.kt`) |
| --- | --- | --- |
| 包一块内容 | `<KitGlow trigger? play? className?>{内容}</KitGlow>` | `KitGlow(modifier, trigger, play) { 内容 }` |
| 给现成件加光 | 同上 | `Modifier.kitGlow(KitGlowTrigger.Once, n)` |
| 触发 | `"always" \| "hover" \| "once"` (默认 hover) | `KitGlowTrigger.Always / Hover / Once` (默认 Hover) |

## 用在哪

- 长文本复制框 (`KitCopy field`, 见 [feedback.md](feedback.md)): 复制成功时 once 扫一次, 两端同; 接入 Agent 窗口的接入语, 终端命令, 邀请码都随它生效。
- 截图: Web `?mock=glow` (`kit/glow.harness.tsx`, `&theme=light` 看浅色); 安卓 `GlowShotTest` 出到 `ui/build/outputs/roborazzi/kit/glow/` (常驻逐帧, 复制后 300 / 700 / 1100ms)。

## 插件与替换

- 现在能盖的一层是颜色: 主题插件改 `info` `chart4` `chart3` 就换光的颜色 (两端同一个合成顺序 `composeTheme`)。
- 整件替换或叠加 (插件换一种光, 再叠一层) 要组件扩展点, [README.md](../README.md) 第 6 节写了 "组件库按 插件 > 默认 取实现", 两端都还没实现; 等统一切点设计落地后, KitGlow 是一个件一个入口, 接上即可, 不在本件里另造注册表。
