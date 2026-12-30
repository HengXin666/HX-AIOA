# Agent 交互界面: 事件流, 过程折叠, 等人中断, 声明式卡

来源
- [BV1k6EPzjECG](https://www.bilibili.com/video/BV1k6EPzjECG/) 《Copilot AG-UI: Agent 前后端交互协议》 沧海九粟, 2025-05-14 + [AG-UI Events](https://docs.ag-ui.com/concepts/events), [Interrupts](https://docs.ag-ui.com/concepts/interrupts), [Subagents](https://docs.ag-ui.com/concepts/subagents) 文档 (下称 AG-UI)
- [BV1eo1UztEeu](https://www.bilibili.com/video/BV1eo1UztEeu/) 《让 AI 的回答直接长出界面: dsh-a2ui 深拆》 AI技术投降派, 2026-12-14 (简介带章节表与机制摘要, 下称 dsh-a2ui)
- [BV1rhRLBUEKs](https://www.bilibili.com/video/BV1rhRLBUEKs/) 《A2UI v0.9: 不是让 AI 写前端, 而是让 Agent 使用业务组件》 产品总监看AI, 2026-05-02 + [A2UI 1.0 发布博客](https://developers.googleblog.com/a2ui-10-build-delightful-fast-reliable-agentic-experiences) 2026-11-11 (下称 A2UI)
- [BV18xoeBXEHd](https://www.bilibili.com/video/BV18xoeBXEHd) 《AI Agent 不止聊天: 高带宽协作界面设计解析》 量子菠萝_ 搬运 AI Engineer, Legora CTO Jacob Lauritzen, 2026-04-24 (下称 Legora)
- [BV1Hyug6xEjw](https://www.bilibili.com/video/BV1Hyug6xEjw/) 《吴恩达生成式 UI: 用 AI 搭交互智能体界面》 DeepLearning.AI 短课中文重制, 2026-08-08 (付费档, 只读到简介与目录, 下称 GenUI 课)

视频只读了页面标题与简介, 没有转写, 时间点留空; 机制以 AG-UI 文档与 A2UI 博客为准。外部协议只借形态, 不引入它们的 SDK。

AIOA 对应: 群流 "一件事一张卡" (#2340), 回合卡版式 (#1859), 进度卡 `protocol/src/v1/progress-card.ts` (同一消息 id 按 dedupeKey 整卡重发, 至少隔 30 秒), 回合状态机 `protocol/src/v1/turn-state.ts` (#2350), 需要我卡 (#2297), 回合续答 (#2298), 插件声明式视图 `protocol/src/v1/plugin-view.ts`, 收消息通道收敛 (#1195)。

## 一句话

回合是一条有头有尾的事件流: 过程折进卡里按增量更新, 等人是回合的一种结局而不是挂着, 结果用登记过的卡件画而不是一堵字墙。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| O9 | 一次回合 = 一条事件流, 三种固定模式: 生命周期 (`RunStarted` 开头, `RunFinished` 或 `RunError` 二选一收尾, 两头必有), 流式内容 (Start → Content → End, 同一 `messageId` / `toolCallId` 归一串), 状态同步 (Snapshot 整份 + Delta 用 JSON Patch 增量, 发现对不上就要一份新快照)。AIOA: 进度卡与回合卡现在每次整卡重发; 改成首帧快照 + 后续增量, 收尾帧必发, 客户端发现序号断了就拉快照。适用边界: 只借形态; 增量能不能省 CF 行写要按满载口径实测再定, 不先改默认。 | AG-UI Events "Event Flow Patterns", "Lifecycle Events", "StateDelta"; BV1k6EPzjECG 简介 | 待落 → #2340, #1195 |
| K22 | 过程活动单独成类: `ActivitySnapshot` / `ActivityDelta` 带 `activityType` (如 PLAN, SEARCH), 夹在两条消息之间, 跟文本消息共用 id 空间但内容是结构化对象; 活动消息不回传给 Agent。AIOA: 转发回显, 回执, 送达重试, 自动分类 都算回合卡里的 "活动", 按类型折进 "过程 N 条", 不当群消息一条条画; 它们也不进 Agent 的上下文。 | AG-UI Events "Activity Events", "MessagesSnapshot" | 待落 → #2340 |
| D32 | 等人是回合的一种结局: 回合以 `outcome: interrupt` 收尾, 每个中断带 `id`, `reason`, `message`, 可选 `toolCallId`, `responseSchema`, `expiresAt`; 人作答后开新一轮, 输入带 `resume[]` (`interruptId` + `resolved` / `cancelled` + `payload`), 拒绝写在 payload 里不另设状态, 签名之类放 `metadata`; 过期不自动取消, 仍挂着等取消; 可一次取消全部。AIOA: 需要我卡作答按中断 id 回到原回合续 (对上 P11 签名幂等, K20 送回发问回合); 等人期间回合可落定为 "等人", 不算卡死。适用边界: 桥接网关续答仍按原会话续 (D22), 不新开会话。 | AG-UI Interrupts "Lifecycle", "The Interrupt type", "Resuming a run" | 待落 → #2297, #2298 |
| D33 | 子 Agent 归属: `subagentRunId` 标一次调用, 不是一个定义; 界面上折叠组, 转圈, 进度行按它分, 不按它持久化, "哪类子 Agent" 用 `name`; 子 Agent 以 `suspended` 结束时恢复可复用同一 id, 客户端要当 "等待 → 运行" 的续, 不当新的一张。AIOA: 同一 Agent 的多段回复与续答画在同一张回合卡上 (等人 → 工作中), 不因续答新起一张卡; 子 Agent (`hxoa --as`) 的产出在卡内按调用分组。 | AG-UI Subagents "subagentRunId identifies an invocation", "Suspension" | 待落 → #2340, #2298 |
| K23 | Agent 只描述要画什么, 应用用自己登记过的组件画: 模型只能放和配置登记过的组件, 造不出没登记的; 敏感值在服务端绑定, 不经过模型; 界面边算边流式出现; 1.0 加了双向函数调用 (选择器当场查可用性)。AIOA: 已有插件声明式视图 (`plugin-view.ts` 的 ViewLine / ViewCell); Agent 交回结果时用登记过的卡件 (PR / issue / 议题胶囊, 选项卡, 进度条) 而不是长段文字; 卡件目录即白名单。适用边界: 规章要求现有卡片样子不改, 新卡件先出成品图例等 Heng_Xin 点头。 | A2UI 1.0 博客 "Why A2UI", "What's new in 1.0"; BV1rhRLBUEKs 简介 (组件目录, 权限边界, 可执行动作) | 待落 → #2340 (群流卡件), #2297 (作答卡) |
| K24 | 该画才画: 常驻提示词 2.8KB 一张判断表, 三行以上可比数据出表格, 趋势出图, 参数公式出滑块, 算法步骤出分步播放; 单个事实和寒暄一律纯文本。流式时残缺 JSON 用恢复扫描器取已闭合片段, 写完一个组件先立骨架, 校验后的正式快照再替换预览。悬停, 排序, 滑块等交互全在本地, 不发消息; 只有审批按钮走原生通道回传, 绕不过权限。安全: 无 eval, 无原始 HTML 注入, 白名单表达式, 结构配额。AIOA: 群流与回合卡的本地交互 (展开过程, 排序, 切页签) 不发请求, 省 CF; Agent 回复格式写一张同样的判断表进规章 (单个结论纯文本, 多件对比出表)。适用边界: 项目新 (18 星, A2UI 1.0 刚发半个月), 简介自述流式预览是中间态, 不支持双向函数调用。 | dsh-a2ui 简介 机制一至四, 四盆冷水 | 待落 → #2340; 判断表 → space 派活规章 |
| K25 | 聊天是低带宽接口, 撑不住多步流程; 把任务拆成可验证的子步骤 (verifier's rule), 用结构化文档 / 表格这类高带宽产物协作。AIOA: 议题卡就是那份产物, "现在" 一栏不再整段贴, 改成 状态 / PR / 卡点 三个结构化字段, 群流只发变化一行; 每个子步骤带能验证的证据 (对上 D20 完成门)。 | Legora 简介三点 | 待落 → #2340 (议题卡变化一行) |
| P12 | 生成式界面三种做法按场景选, 可混用: 受控 (应用写死的组件, Agent 只填数据), 声明式 (登记组件目录, Agent 组合), 开放式 (MCP Apps 这类自带页面); 声明式目录用来防组件爆炸。AIOA 口径: 进度卡 / 回合卡这类高频固定的走受控; 插件走声明式视图; 开放式只在声明式表达不了时用。适用边界: 课程是付费档, 只读到简介与章节目录, 三种做法的取舍细节没看到。 | GenUI 课 简介 (三大支柱, 声明式组件目录与开放式 MCP Apps) | 待落 → #126 (Agent GUI 专项) |

## 用法

- 做群流一件事一张卡 (#2340) 与回合卡 (#1859) 前读 O9, K22, D33, K24, K25。
- 做需要我卡 (#2297) 与续答 (#2298) 前读 D32, 并对照第 2 批 K14, 第 3 批 P10, 第 4 批 K20, P11。
- 做插件视图或新卡件前读 K23, P12; 新卡件先出成品图例。
