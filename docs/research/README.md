# 常驻调研沉淀 (议题 #31332)

固定一个人 (产品调研-B站常驻专人) 持续看 B 站和开源项目里的 看板 / 调度 / Agent 协作 / UI 做法, 把能落到 AIOA 的写成条目。别人做相关议题前先读这里, 在这里接着补, 不用重看视频。

## 放在哪

- 本目录 `docs/research/` (随 main 走, 谁都能读): `README.md` 是目录和批次记录, `entries/` 每个来源主题一份, `AGENTS.md` 是写法规范。
- 来源原始转写不入库 (版权与体积), 需要时按条目里的 BV 号和时间点回看。

## 别人怎么用

- 做某个议题前: `grep -rn "#<议题号>\|<关键词>" docs/research/` 找到挂在它上面的条目, 条目里的 "做法" 一栏就是起手方案。
- Agent 加载: 在 hxoa 工作区里 `hxoa cat docs/research/README.md` 再按目录读对应 entries; 不在工作区时读 GitHub 上 main 分支的同名文件。
- 引用: 议题和 PR 里写 `research K3` (条目编号), 落地后把那一格改成 `已落 #N`。
- 想补一条: 按 `AGENTS.md` 的格式加到对应 entries 文件 (没有就新建一份), 同一个提交更新下面的目录与批次。

## 更新怎么通知

- 每批调研一个提交, 标题 `docs(research): 第 N 批 <主题>`, 走 PR 合入 main。
- 合入后调研人在议题 #31332 回一行: 载体链接 + 本批新增条目编号 + 状态变化 (哪几条从待落变已落)。
- 条目状态只在 entries 文件里改, README 的批次表只追加。

## 目录

| 文件 | 主题 | 条目 | 来源 |
|---|---|---|---|
| [entries/2026-12-kanban-bot-panel.md](entries/2026-12-kanban-bot-panel.md) | Agent 看板: 等我确认, 降噪, 并发, 工时 | K1-K10 | BV1FqStzxEZE, BV1FCU2zgE1U, OtherWow/orca-bot-attendance |
| [entries/2026-12-dispatch-org.md](entries/2026-12-dispatch-org.md) | 调度与并行协作: 怎么分活, 汇报线, 错峰学习 | D1-D14 | BV1nZUCzAEGZ, BV13cUmzZEoZ, BV1dVUZzbEMf, BV1FCU2zgE1U, BV1TjSYzLE8y |
| [entries/2026-12-control-plugins.md](entries/2026-12-control-plugins.md) | 总控台三件: 交接关系图与汇报层级, 定时任务热力与撞车, 决策卡防超时 | P1-P9 | BV1P7SgzLE81, Regia, Automation Control, Decision Gate |
| [entries/2026-12-octopus-collab.md](entries/2026-12-octopus-collab.md) | 跨项目派活协议与隔离模式 | O1-O5 | BV1HX1nz4EVo, AIDotNet/Octopus |

## 批次记录

| 批次 | 日期 | 新增 | 已落 | 备注 |
|---|---|---|---|---|
| 1 | 2026-12-28 | K1-K10, D1-D14, P1-P9, O1-O5 | K1-K5 (#1324/#2181), D3 (#2127), D6 (#769), D11 (#752/#754) | 载体建立; 6 个视频转写 + 5 个开源仓库 README |
