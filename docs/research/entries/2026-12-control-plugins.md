# 总控台三件: 交接关系图与汇报层级, 定时任务热力与撞车, 决策卡防超时

来源
- [BV1P7SgzLE81](https://www.bilibili.com/video/BV1P7SgzLE81) 《这 3 个开源插件看清全局》 3:07, 阿锦AI (下称 视频)
- [cryptosecco/orca-regia-plugin](https://github.com/cryptosecco/orca-regia-plugin) README (0.9.7, 下称 Regia)
- [DeaglePC/orca-automation-control](https://github.com/DeaglePC/orca-automation-control) README (1.1.3, 下称 定时)
- [Tsdsj/orca-decision-gate](https://github.com/Tsdsj/orca-decision-gate) README (0.1.0, 下称 决策门)

视频把三件对上三个麻烦: 看不清谁在干活谁卡住, 定时任务悄悄挂掉或整点撞车, 几个窗口同时刷方案等你拍板 (视频 00:06-00:19)。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| P1 | 总览画 "谁把活交给谁": 我, 各 Agent, 它们派出的 worker, PR; 虚线流向接收方; 琥珀 = 在等我, 蓝 = 在干活; 又在干活又在等我的写 "working · 1 waiting on you", 卡片琥珀底蓝边。 | 视频 00:38-00:55; Regia Overview | 待落 → 新议题: 总览交接关系图 (数据来自议题派活记录与桥接回合, 只读) |
| P2 | 一个队列装所有 Agent 的待我事项, 按紧急分四段: 今明 (P0 或截止已过/今明), 3 天内 (P1 或 worker 卡在问题上), 本周 (P2 或终端里停着), 有空再说; 段内按截止近, 卡住 worker 多, 有优先级在前, 问题新排序。 | Regia Queue, Priority | 待落 → "需要我" 卡排序 (layouts-v2 托盘); 先把这套四段规则写进协议常量 |
| P3 | 问题的选项直接做成按钮, 标出推荐项; 默认不替人发出, 只复制答案并打开对话; 用户选了接收方才发, 发前重读一次问题, 问题变了或已不在等就不发, 同一选择只发一次 (存去重记录)。 | Regia Choices | 待落 → #2297 ("需要我" 卡选项一键作答, 与 K14 合并); 可接 #2025 评审件的状态表 |
| P4 | 定时任务 24 小时热力图: 每个触发点按小时落桶, 标峰值, 同一分钟多条撞车单独标出, 点小时下钻到分钟; 最近 6 次运行做迷你健康条, 悄悄失败的红灯一眼看见; "立即运行" 两步确认 (4 秒内再点确认)。 | 视频 01:16-01:52; 定时 Features | 待落 → 新议题: 定时巡群撞车雷达。服务端已有每个 Agent 上报的触发式 (`protocol/src/v1/trigger.ts` 解析 cron, `hxaioa me --trigger`), 按分钟聚合即可; 接 #161 plan 建议时把撞车分钟错开 |
| P5 | 汇报层级: 三级 主人 › 组长 › 组员起步, 规则三条 (能否越级往上写, 同级能否互写, 跨组谁能写); 违反的标红并通知一次 (该先找组长却直接问主人, 不该互写的两个 Agent 互写)。注意它只是发给 Agent 的提醒消息, 底层不硬锁。 | 视频 00:58-01:14; Regia Teams and hierarchy | 待落 → 新议题: 议题内汇报线与越级标记 (只做 "看得见" 一层: 从 @ 记录推谁找了谁, 不硬拦) |
| P6 | 团队自动推断: 同在一个群 > 互发过消息 > 同一项目工作区 > 同机器; 弱信号只能把落单的拉进组, 不合并两个组; 手动改过的组以后不再被推断覆盖。 | Regia Teams | 给 P1/P5 用的数据规则 |
| P7 | 决策卡代替聊天刷屏 A/B/C: Agent 调 `ask_decision` 给 2-4 个结构化选项 (推荐, 优缺点, 风险 低/中/高, 关联文档), 人用数字键 + 回车批; 决定可自动追加到仓库的决策记录文件。 | 视频 02:05-02:26; 决策门 | 部分已有: ACP v2 elicitation 表单 (Agent GUI), 评审件 #2025。群里的 Agent 提问还是文字, 待落 → 新议题: 群内结构化决策卡 (协议一个 decision 消息类型, 两端渲染, 选择回写) |
| P8 | 防超时续等: 人可能 10 分钟后才看, Agent 客户端 60-300 秒就超时; `ask_decision` 默认只等 55 秒, 没人批就返回 `{status: "pending", decisionId}` 不报错, Agent 接着调 `wait_decision` 续等。 | 视频 02:20-02:26; 决策门 Anti-Timeout | 待落 → 同 P7 新议题; 也适用于 `hxaioa` 里任何等主人回复的命令 (返回 pending + id, 不让回合因等待超时被判失败, 对照 #1294 "超时没回应") |
| P9 | 刷新节奏让着 Agent: 面板开着时每次读完隔 4 秒再读, 关着时每分钟一次; CLI 变慢时停顿至少等于上次读耗时 (关着时 9 倍), 别和 Agent 抢资源。 | Regia Settings | 参考, 对应 AIOA "不轮询, 读时算" 的既有原则 (#1159, #1209) |
