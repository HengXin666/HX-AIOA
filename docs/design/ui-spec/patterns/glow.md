# 流光着色 (glow)

什么时候读: 想让一块内容 "亮一下" 或 "活起来" (扫光, 流光, shimmer, 彩色高光, 混合模式着色), 或要给某个动作一个光效确认。

主人原话 (#577): "无论是手机端还是 Web 端, 我都希望有这种特效, 并把它作为通用模板。不要给某个地方做特化, 我希望它是真正被复用的。" 参考效果是 kippe07 的推文: 渐变光层叠在深色 logo 与字上, `mix-blend-mode: lighten`, 深色部分染上渐变色, 白底不变。

## 规则

1. 光效只有一个件: Web `<KitGlow>`, 安卓 `KitGlow { }` / `Modifier.kitGlow(..)`。页面与别的件不写混合模式 (安卓 `BlendMode` 只许 Porter-Duff 合成类, 起别名也报), 不自造扫光 (不论叫什么), 不用 HX-UI 的 `WorkingIndicator` / `hx-shimmer-text` / shimmer 按钮, 页面不手写 `aioa-glow` 类名或 `data-look` 绕开组件。`tools/check-glow.ts` (`pnpm run check:kit`, PR CI 的 `kit.yml`) 守, 判 "扫光" 看动画会不会让渐变 (conic 旋转环除外, 渐变字也算) 走起来:
   - 无限循环按整个文件 / 函数算: Web 文件里有渐变, 又有 `infinite` (含 `animate-[..infinite]`), `repeat: Infinity`, `iterations: Infinity`; 安卓同一函数里有渐变画笔 (`Brush.(Companion.)linear/horizontal/vertical/radialGradient`, 裸 import 的 `linearGradient(` 与别名, `Linear/RadialGradientShader`, `android.graphics.Linear/RadialGradient`), 又有 `rememberInfiniteTransition`, `infiniteRepeatable`, `withFrameNanos` 这类帧循环。
   - 一次性动画要落在同一个元素上才算: Web 是包住渐变的 JSX 开标签或对象字面量里有 `animation(-name):` (名字按本文件 keyframes 查, 只动 opacity 的与 `none` 不算), `.animate(`, 动位置类属性的 motion `animate={{ x / y / translate* / left / backgroundPosition* / maskPosition* / --变量 }}` (`animate={false}`, 只动 opacity / scale / pathLength 的不算), 非内置的 `animate-*` 类 (`spin` `pulse` `ping` `bounce` 不算); CSS 是同一块, 或给同一个元素 (选择器最右段的类与伪元素相同) 的另一块加了动画, keyframes 判法同上, `<style>` 等模板串按 CSS 判; 安卓是画笔调用的参数里用到了动画绑定的值 (`val x by animate..`, `Animatable`, `updateTransition(..).animate*`, `animate(..) { v, _ -> x = v }`, 以及由它们算出来的 `val`), `animateItem` / `animateContentSize` / `animateEnterExit` 只动布局, 不算。
   - 与渐变无关也报: keyframes (含 `@-webkit-keyframes`) 动 `background-position(-x/-y)` / `mask-position(-x/-y)` / `--变量`, motion 或 `.animate(` 直接动 `backgroundPosition` / `maskPosition` / `--变量`, 名字含 shimmer / sheen / shine / glint / glow / sweep 的 keyframes, canvas `globalCompositeOperation`, SVG `<feBlend>`; SVG `<animate>` `<animateTransform>` `<animateMotion>` `<set>` 在 `<linearGradient>` / `<radialGradient>` 里, 动渐变属性 (`offset` `gradientTransform` `stop-color` ...), 或在 `url(#..)` 填充的元素上移动; 安卓 `PlaceholderHighlight.shimmer()`。
   - CSS 只放行 `client/web/src/index.css` 这一个文件里选择器全以 `.aioa-glow` / `.aioa-glow-clip` / `.aioa-glow-band` 开头的块与 `@keyframes aioa-glow-*`, 没有存量例外; 每条规则的反例与正常写法 (淡入 + 静态渐隐, `animate={false}`, `animate-pulse` 骨架, SVG 呼吸点, 安卓 `animateItem` 等) 都在 `--self-test` 里 (用例 `tools/check-glow-cases.ts`)。靠代码评审的: 跨函数或跨文件传动画值 (如包进 `rememberReveal`), 动父元素带着渐变子元素走的一次性动画, 拼字符串类名, 渐变与动画分在两个文件。
2. 画法: 一道宽为内容 0.6 的柔边光带从左扫到右, 竖向是内容高 1.5 倍的椭圆, 边缘羽化 (Web `blur` + 50% 圆角, 安卓椭圆渐隐), 两端同形。两种 `look`:
   - `blend` (默认, 混合着色): 浅色主题用 lighten (深色的字与图标染色, 浅色底不变), 深色主题用 darken (浅色的字与图标染色, 深色底不变); 要放在和主题同明暗的不透明底上。
   - `ink` (文字高光): 光只落在内容自己的笔画上 (Web 渐变裁到字, 安卓 SrcAtop), 不看底色, 放在任何底上; 用在底色和主题明暗不一致的地方, 如 Agent 气泡里的 "思考中"。
3. 颜色只取令牌 `info` -> `chart4` -> `chart3` (tone 的 primary / accent / amber), 主题插件 (`core.theme.base`) 改这三个令牌就换光的颜色; 页面不传颜色。
4. 时长同 [presence.md](../presence.md) 的 `R.sheen`: 扫 1600ms, 循环时停 600ms; 缓动两端同一条 `cubic-bezier(0.42, 0, 0.58, 1)` (屏上移动用 ease-in-out, 见 [motion.md](../motion.md); 安卓 `CubicBezierEasing(0.42f, 0f, 0.58f, 1f)`); 页面不传速度与缓动。
5. 只开触发方式与 `look`: `always` 常驻循环, `hover` 指针停留 (安卓是按住) 时循环, Web 只在有悬停的设备上生效 (`@media (hover: hover)`, 触屏点过不会一直亮), `once` 每当 `play` 变大扫一次 (0 不扫)。
6. 系统减弱动态效果 (Web `prefers-reduced-motion`, 安卓 `LocalReduceMotion`) 时不出光, 内容照常显示; 光效从不承载信息, 反馈仍靠文字与图标 (如复制按钮的对勾与 "已复制")。
7. 常驻 (always) 计入 [presence.md](../presence.md) 1.2 的驻扎预算 (一屏最多 2 个非静止驻扎, 超出按 焦点处 > 线程内 > 列表行 > 装饰 降为静止): Agent 正在工作的状态行 ("思考中", "正在看消息") 是线程内当前回复, 每个在工作的 Agent 一处, 它停下光就停; 装饰性常驻一屏最多一处; once 与 hover 不计。
8. `blend` 与件下面已经画好的东西混合: 放在不透明的底上 (卡片, 页面, 胶囊); 圆角内容由调用方给圆角 (Web `className="rounded-full"`, 安卓先 `clip(shape)` 再 `kitGlow`)。Web 外层是 `div`, 光带只在内层裁, 不裁里面元素的焦点环。

## 件

| | Web (`client/web/src/ui/kit/glow.tsx`, 样式 `index.css` 的 `.aioa-glow`) | 安卓 (HX-UI-KT `KitGlow.kt`) |
| --- | --- | --- |
| 包一块内容 | `<KitGlow trigger? play? look? className?>{内容}</KitGlow>` | `KitGlow(modifier, trigger, play, look) { 内容 }` |
| 给现成件加光 | 同上 | `Modifier.kitGlow(KitGlowTrigger.Once, n)` |
| 样子 | `"blend" \| "ink"` (默认 blend) | `KitGlowLook.Blend / Ink` (默认 Blend) |
| 触发 | `"always" \| "hover" \| "once"` (默认 hover) | `KitGlowTrigger.Always / Hover / Once` (默认 Hover) |

## 用在哪

- 长文本复制框 (`KitCopy field`, 见 [feedback.md](feedback.md)): 复制成功时 once 扫一次, 两端同; 接入 Agent 窗口的接入语, 终端命令, 邀请码都随它生效。
- Agent 正在工作的状态行: 安卓气泡里的 "思考中" / "正在看消息" (`ChatBubble.kt` 的 `AgentStatusLine`), Web 云 Agent 列表下方的状态行 (`ChatStatusLine live`) 与云端发来的工作中状态块 (只在还在流式的那条, 历史与回显静止, 同安卓 `CaMessages.kt`), 都是 always + ink; 两端原来各自的扫光 (安卓 ShimmerText, Web HX-UI `WorkingIndicator`) 已删。
- 截图: Web `?mock=glow`, 云 Agent 状态行 `?camock` (`kit/glow.harness.tsx`, `&theme=light` 看浅色); 安卓 `GlowShotTest` 出到 `ui/build/outputs/roborazzi/kit/glow/` (常驻逐帧, 复制后 300 / 700 / 1100ms, 思考中逐帧 `thinking-*`)。

## 插件与替换

- 现在能盖的一层是颜色: 主题插件改 `info` `chart4` `chart3` 就换光的颜色 (两端同一个合成顺序 `composeTheme`)。
- HX-UI 组件内部的 "工作中" (Agent GUI 的工具行, 计划当前步, 折叠标题运行中) 还是 HX-UI 自己的 `hx-shimmer-text`, 改在 HX-UI 侧: [HengXin666/HX-UI#90](https://github.com/HengXin666/HX-UI/issues/90) 把效果收成可替换的件, 由 KitGlow 接上或注入。
- 整件替换或叠加 (插件换一种光, 再叠一层) 走 [#578](https://github.com/HengXin666/HX-AIOA/issues/578) "万物皆插件 = 处处可切面" 的 UI 皮切点 (如 `ui.kit.glow`); [README.md](../README.md) 第 6 节的 "组件库按 插件 > 默认 取实现" 两端都还没实现; 切点落地后 KitGlow 两端各一个入口 (Web `kit/glow.tsx`, 安卓 `Modifier.kitGlow`) 接上即可, 不在本件里另造注册表。
