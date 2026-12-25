# 安卓动效与一致性盘点 (#1107)

2026-12-24 归鸿盘点。范围: `client/android` 的 App 页面 (`app/src/main`, `app/src/pages`) 与组件库 (`ui/src/commonMain`)。规范是 `motion.md`, 本文只记 "现状哪里不对, 这次改了什么, 还剩什么"。脚本可重跑: 每个含 `@Composable` 的文件数动效 API, 裸 `clickable`, Material 曲线 / 裸 `tween`。

## 盘点结论

| # | 问题 | 在哪 | 影响 |
|---|---|---|---|
| 1 | 打开 / 关闭会话没有转场, 整屏硬切 | `BusShell` 里 `if (chatOpen)` 直接换掉首页 | 最常用的一步最生硬 |
| 2 | 推入页返回方向错: 从第二层退回第一层时也按 "推入" 方向滑 (方向只看 "是不是首页"); 用 `tween(240)` 不用 `page` 弹簧 | `BusShell` 的 `AnimatedContent` | 返回像又进了一页 |
| 3 | 群设置, 议题列表, 议题内页, 收藏都是硬切 | `ChatScreen` 里按状态 `return` | 群里换页没有层级感 |
| 4 | 三种按压: `pressable` 0.96 + 120ms tween, `liuliPress` 0.9 + 80/180ms tween, 78 处裸 `clickable` (32 个文件) 出 Material 水波 | 全局 | 同样是点, 手感三种 |
| 5 | 分段 `Tabs` 选中块瞬移, 字色硬切; `KitTabs` 内容硬切 | `Tabs.kt`, `Kit.kt` (原 `AioaKit.kt`, 现在 HX-UI-KT) | 切页没有过程 |
| 6 | `Chip` 选中底色与字色硬切; `KitRow` 选中底硬切 | `Controls.kt`, `KitRow.kt` | 选择没有反馈 |
| 7 | `Field` 聚焦与出错描边硬切, 错误文字直接顶出来, 提交被拒不抖 | `Field.kt` | 出错不醒目又突兀 |
| 8 | 数值卡 加载 / 空 / 出错 / 有值硬切; 数字滚动永远向上, 用裸 `tween` | `Card.kt` `StatCard` | 刷新时一闪 |
| 9 | Material 曲线 `FastOutSlowInEasing` 3 处, 无曲线 `tween` 2 处 | `GhCharts`, `HomeCharts`, `HomeShell`, `Orbit`, `States` | 与苹果手感的规范不一致 |
| 10 | 395 / 491 个界面文件自身不写动效 | 多数只摆 kit 件 | 靠 kit 件带动效, 所以本次从 kit 补 |

## 本次改动

- 新增 kit `KitTransitions.kt`: `KitPages` (按 `KitDepth` 深度判推入 / 返回 / 平级, 单测 `MotionShotTest.方向表`), `KitSwap`, `kitRevealIn/Out`, `kitPopIn/Out`, `rememberKitShake`, `kitClickable`; 数值全部来自 `motion.md` §1 (page / smooth / snappy / press 弹簧, fadeIn 180 / fadeInFast 120 / 退场 70%, crossfade 100 + 150 晚 50)。
- 1 2 3: `BusShell` 首页 / 推入页 / 会话合成一个 `KitPages` (会话深度最大), `ChatScreen` 群里各页同样; 返回时被拿走的页盖在上面滑走。
- 4: `pressable` 与 `liuliPress` 改 press 弹簧 (可打断), 78 处裸 `clickable` 由脚本 (`tools` 外的一次性 codemod) 换成 `kitClickable`; `tools/check-motion.ts` 进 `check:kit` 防回退。
- 5 6: `Tabs` 选中块前沿先走后沿晚 30ms (§4.2), 字色 180ms; `KitTabs` 内容交叉淡入; `Chip` / `KitRow` 选中渐变。
- 7: `Field` 描边颜色渐变, 错误 / 提示行内展开与交叉淡入, 新错误抖一次。
- 8 9: `StatCard` 状态交叉淡入, 数字按增减方向滚; Material 曲线换 `HxMotion.easeOut`, 骨架呼吸按 §1.3 1200ms 一个来回。
- 减弱动态效果 (`LocalReduceMotion`): 位移全部换成淡入, 不抖, 不缩。

## 还没做 (下一批)

- 预测返回手势 (`PredictiveBackHandler`) 跟手驱动 `KitPages` 进度。
- 列表增删: 首页会话行, 待办, 成员列表的 `animateItem` 与删除先缩后移。
- 搜索页 (全屏 Dialog) 进出, 推送引导与更新公告弹层的玻璃渐入。
- 令牌已收进 `HxMotion` (Motion.kt, #1107 望舒), `KitMotion` 与 `Springs` / `AioaMotion` 删除, `KitTransitions` 改从 `HxMotion` 取值; 琉璃 `LiuliMotion` 仍是叠在上面的皮。
