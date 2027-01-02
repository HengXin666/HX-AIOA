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
| [entries/2026-12-agent-overview-handoff.md](entries/2026-12-agent-overview-handoff.md) | Agent 总览与交接: 要不要我, 能不能续, 只传结论 | K11-K15, D15-D19, O6 | BV1vp5e6xETa, BV1WGsi6MEJm, BV1A9pv6YEWA, BV1Qu4s64E7D, BV1VyN86pEPp, BV1PmH46rE7X, Claude Code agent view 文档, agent-hud-open |
| [entries/2026-12-board-teams-inbox.md](entries/2026-12-board-teams-inbox.md) | 看板状态机, Agent 团队, 待我收件箱: 依赖自动放行, 卡点分因, 派活去重 | K16-K19, P10, D20-D24, O7 | BV1Vm556BERU, BV154Z5B5EYJ, BV1zn8A6nEVR, BV1fykHY6EAF, BV1PRrwBUERz, BV15Yp262Ezc |
| [entries/2026-12-supervisor-gates.md](entries/2026-12-supervisor-gates.md) | 总管验收门, 巡检降噪, 异步审批, 交回格式: 落定不等于完成, 没变不叫醒 | K20-K21, P11, D25-D31, O8 | BV1nWCAziEFn, BV1P6sr6WETS, BV1ecsH6EED5, BV1ABsE64Eab, BV1AJyCzsEo2, BV1V2SczeEnJ, BV1jMUyzxEcN, BV1w8H56vEAD, BV1281qzjEXk |
| [entries/2026-12-agent-ui-stream.md](entries/2026-12-agent-ui-stream.md) | Agent 交互界面: 事件流, 过程折叠, 等人中断, 声明式卡 | K22-K25, P12, D32-D33, O9 | BV1k6EPzjECG, BV1eo1UztEeu, BV1rhRLBUEKs, BV18xoeBXEHd, BV1Hyug6xEjw, AG-UI 文档, A2UI 1.0 博客 |
| [entries/2026-12-cf-do-cost.md](entries/2026-12-cf-do-cost.md) | CF 额度: Durable Objects 何时计费, 何时起不来, 怎么少醒 | O10-O15, D34 | DO 定价 / 生命周期 / WebSocket / 代码更新 官方文档, BV1ompf69E9K, Billflare D1 行读复盘 |
| [entries/2026-12-agent-memory.md](entries/2026-12-agent-memory.md) | Agent 记忆与知识沉淀: 写什么, 何时过期, 怎么检索与引用 | D35-D40, P13, O16 | Anthropic《The components of agent memory》, Claude Code 记忆文档, BV1M7UMzCEX7, BV12UYY6sEmb |
| [entries/2026-12-ci-merge-pipeline.md](entries/2026-12-ci-merge-pipeline.md) | CI 与合入流水线: 偶发失败, 被取消的检查, 合并队列, 部署后核验 | O17-O19, D41-D42 | Gradle 偶发测试博客, GitHub Actions 并发文档, GitHub 合并队列文档, BV1cSJy6jEPS |
| [entries/2026-12-mobile-battery-keepalive.md](entries/2026-12-mobile-battery-keepalive.md) | 移动端电量与后台连接保活: 深睡闹钟配额, 豁免状态, 网络抖动重连, 补拉合帧 | O20-O22, D43 | Android Doze 与 App Standby 文档, Android 降低定期更新影响文档, 哔哩哔哩技术《千万长连消息系统》 |
| [entries/2026-12-plugin-perm-sandbox.md](entries/2026-12-plugin-perm-sandbox.md) | 插件权限与沙箱隔离: 可选权限与单项撤销, 故障熔断, 资源隔离, 版本回滚 | P14, O23, D44-D45 | Chrome chrome.permissions 文档, VS Code 扩展市场文档, Cloudflare Dynamic Workers 文档 |

## 批次记录

| 批次 | 日期 | 新增 | 已落 | 备注 |
|---|---|---|---|---|
| 1 | 2026-12-28 | K1-K10, D1-D14, P1-P9, O1-O5 | K1-K5 (#1324/#2181), D3 (#2127), D6 (#769), D11 (#752/#754) | 载体建立; 6 个视频转写 + 5 个开源仓库 README |
| 2 | 2026-12-29 | K11-K15, D15-D19, O6 | 部分已落 K11 (#2181), K13 (#2169), D15 (#769), D16 (#830/#2127), D18 (#769/#752) | 6 个视频只读简介, 机制按官方文档与 README; 待落新开 #2297-#2302, 第 1 批 P3 回填 #2297, O1 回填 #2300 |
| 3 | 2026-12-29 | K16-K19, P10, D20-D24, O7 | K16 部分 (`todo --after`) | 第 2 批在 PR #2303; 本批新开 #2310, 其余挂 #2215 #2273 #2297-#2302 #2305; 6 个视频简介 + 5 份文档 / README |
| 4 | 2026-12-29 | K20-K21, P11, D25-D31, O8 | D25 (#2326), D26 (#2325); 第 3 批 D20 (#2312) | 先写在议题 #31332 共享 space, 门禁 B (#2377) 上线后 2026-12-30 落仓; 9 个视频简介 |
| 5 | 2026-12-30 | K22-K25, P12, D32-D33, O9 | 无 (都挂 #2340 #1859 #2297 #2298 #1195 #126) | 5 个视频页面简介 + AG-UI Events / Interrupts / Subagents 文档 + A2UI 1.0 博客; 外部协议只借形态 |
| 6 | 2026-12-30 | O10-O15, D34 | 无 (都挂 #1868 #1909 #1405) | 4 份 Cloudflare 官方 DO 文档 + 1 个视频简介 + 1 份 D1 复盘; 只补仓库 CF 设计文档没写到的层 |
| 7 | 2026-12-30 | D35-D40, P13, O16 | 无 (挂 #2263 #877 #1834 #1691 #970 #972) | 1 篇 Anthropic 研究 + 1 份 Claude Code 文档 + 2 个视频简介; 只补作用域文件, 知识库, 交接包没写到的口径 |
| 8 | 2026-12-30 | O17-O19, D41-D42 | 无 (挂 #2258 #2171) | 1 篇 Gradle 博客 + 2 份 GitHub 文档 + 1 个视频简介; 先读 deploy / server-test / ixd-gate 工作流现状再写 |
| 9 | 2026-12-30 | O20-O22, D43 | 无 (挂 #8 #528) | 2 份 Android 官方文档 + 1 篇 B 站技术专栏; 先读安卓 link 包, battery.md, hub.ts 补拉现状, 只写缺口 |
| 10 | 2026-12-30 | P14, O23, D44-D45 | 无 (挂 #1171 #1405) | 3 组官方文档 (Chrome, VS Code, Cloudflare); 先读 plugin-arch.md, plugin-trust.ts, kernel.ts, allow-store.ts 现状, 只写缺口 |
