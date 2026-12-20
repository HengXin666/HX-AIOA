# 选择器 (picker, #535 #536)

从几个选项里选一个或几个: 单选, 多选, 筛选标签, 分段, 找人, 日期时间。两端每一类只有一个件, 同名。

## 一条规则

先判断是哪一类, 再用表里那一个件; 页面不自己拼 (一排按钮换颜色, forEach 拼 Chip, 直接用 HX-UI ToggleGroup / ChipGroup 都算第二套, `pnpm run check:kit` 会报)。

| 类 | 什么时候 | Web | 安卓 |
| --- | --- | --- | --- |
| 分段 | 2 到 5 个互斥选项, 总有一个选中: 切换视图或一个值 (时间范围, 状态, 优先级, 身份) | `KitSegment` | `KitSegment` |
| 筛选标签 | 一排过滤条件: 单选且能回到 "全部", 或多选, 可带计数; 筛选条放不下横向滚动, 表单里的单选 `wrap` 换行 | `KitChips` | `KitChips` |
| 找人 | 加成员, 指定谁能 @: 全员名称搜索, 真头像, 多选, 选完给身份 | `KitPeoplePicker` | `KitPeoplePicker` |
| 长列表单选 | 选项多于 5 个, 或在设置行里改一个值 | HX-UI `Select` | `MenuRow` + `CheckItem` |
| 日期时间 | 截止, 提醒时刻 | 待做 `KitDateTime` (现在是 `Input type=datetime-local`) | 待做 (现在是 material3 `DatePicker` 对话框) |

分不清时: 总有一个选中且不超过 5 个 → 分段; 能 "全部" / 不选 / 多选 → 筛选标签; 超过 5 个 → 长列表单选。

## 件与参数

- `KitSegment`
  - Web: `label` (读屏名, 必填), `options: KitChoice[]` (`value` `label` `icon?` `disabled?`), `value` (可为 null: 数据没到时一项都不亮), `onChange(v)` (点已选中的不回调), `fill?` (平分整行), `className?`。底层 HX-UI ToggleGroup (outline, sm), 观感取 HX-UI 皮肤 (默认 multica); 只有选中项改成主色实底 (`sem-accent` 底, `sem-on-accent` 字, 悬停不褪), 皮肤的 accent 底在暗色下与没选的分不开 (#799), 与安卓 primaryContainer 实底一致。
  - 安卓: `KitSegment(items, selected, label, onPick, modifier, fill = false)`, 琉璃分段 (panel.css .liuli-seg), 原 `LiuliSeg` 已删。
- `KitChips`
  - Web: `label`, `options` (多一个 `count?`), 单选 `value: V | null` + `onChange(v | null)`, 给 `all` (true 或文字) 才出现 "全部", 再点已选的回到 "全部"; 多选 `multiple` + `value: V[]`。底层 HX-UI ChipGroup (soft, sm, 计数 99+), 观感取 HX-UI 皮肤 (默认 multica), 端内不另写材质; 选中与悬停要一眼分开 (#572), 皮肤做不到时去 HX-UI 补。
  - 安卓: `KitChips(items, isOn, label, onPick, modifier, all = null, allOn = 一个都没选, onAll, count, icon, wrap = false)`, 横向滚动, `wrap = true` 换行 (表单里的单选, 如待办的分区与提醒, home 库选择, 选项要一眼看全); 单选 / 多选由 `isOn` 与 `onPick` 决定。不要放进另一个横向滚动的 Row 里。
- `KitPeoplePicker`
  - Web: `open` `onOpenChange` `title` `people: Person[]` `scope` `exclude?` `initialPicked?` `roles?` `onDone(ids, role)`; 能选的人用 `ui/people/use-people.ts` 的 `usePeople()`。
  - 安卓: `KitPeoplePicker(title, people: List<PickPerson>, query, onQuery, picked, onToggle, face, ..., footer)`, 放在 `Sheet` 里, 身份与确认放 footer。

## 对标

- 分段: iOS / 微信 / Telegram 设置里的 segmented control, 选中项实底, 不画勾。
- 筛选标签: Telegram 文件夹条, 飞书消息筛选, Slack 搜索过滤: 一排胶囊, 第一个是 "全部", 数字跟在字后面; 选中实底 (主色或反色), 悬停只淡一档底色, 两者一眼分开。
- 找人: 微信 / 飞书 "添加成员": 顶部搜索, 一行一人 (头像, 名字, 用户名), 右侧勾选, 底部 "添加 n 人"。
- 只露关键信息: 选项文字一到四个字, 说明放到点开后; 不给每个选项配图标, 除非图标就是含义。

## 迁移状态

- [x] Web 直接用 ToggleGroup 的 24 处 → `KitSegment` (存储, 外观, 工作 / 审批, 自动归档, 用量 x3, 共享 x2, CF x2, 待办 x5, 网盘 x2, GitHub 授权, 总览走势 x3, Footprint) 与 `KitChips` (GitHub 热力年份)
- [x] Web 按钮换颜色的 11 处 → `KitSegment` / `KitChips` (存储分界, PR 状态, GitHub 历史, 待办看板 x5, 待办紧凑与编辑的分区 x2, 信息流类别)
- [x] Web ChipGroup 的 8 处 → `KitChips` / `KitSegment` (会话筛选, 项目筛选, 插件市场 x4, 总览活跃, 接入云 Agent); `chat-list/filter-chips.tsx` 已删
- [x] Web 找人: `ui/people/PeoplePicker.tsx` → `KitPeoplePicker` (项目成员, 外接令牌 x2)
- [x] 安卓 `LiuliSeg` 2 处, 待办 `Segments` (kit Tabs 当选值) 2 处, 看板维度 Tabs, Chip 拼的互斥选项 12 处 → `KitSegment`; 删 `LiuliSeg` 与 `Segments`
- [x] 安卓 Chip 拼的筛选 9 处 → `KitChips` (存储 OptionRow, 共享资源, 插件市场 x4 (平台与特性拆成两排), 信息流, GitHub 热力年份); 删 `ChipLine` `FilterChip`
- [x] 安卓 `PeoplePicker` → `KitPeoplePicker`
- [x] Web 按钮换颜色的最后 3 处: `me/Sources.tsx` 选数据源类型 → `KitChips`, `todo/TodoEdit.tsx` 周期单位 → `KitSegment` (仍与次数输入框同一行), `chat/connect/AgentConnect.tsx` 本地 / 云 → `KitSegment fill` (带图标)
- [ ] Web: Agent 设置里的 `RadioGroupCard` x3 (带说明的单选卡, 守卫没拦, 不在存量清单里)
- [x] 安卓 forEach 拼 Chip 的最后 11 个文件: 总览看板切换, Docker 主机, CaHxoa 连接, 云 Agent 网关, 资源站分段跳转, 邮件筛选 ("按厂商" 作为最后一项), 会话标签条 ("未读" 作为最后一项), 仓库页签, home 库选择 ("新建 home 库" 改成按钮), 待办编辑分区 ("自定义" 作为最后一项) 与提醒 → `KitChips`; 壁纸压暗 / 模糊, 待办重复 → `KitSegment`
- [ ] 安卓: 设置里的 `ChoiceRow` 单选行 → `MenuRow` + `CheckItem` (守卫没拦)
- [ ] 日期时间: 两端都做 `KitDateTime` 后迁走待办截止
- `tools/check-kit.ts` 的 `PICKER_LEGACY` 已清空: 新出现的 ToggleGroup / ChipGroup, 按钮换颜色, forEach 拼 Chip 一律报错。
