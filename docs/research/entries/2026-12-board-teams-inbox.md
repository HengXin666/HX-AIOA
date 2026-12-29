# 看板状态机, Agent 团队, 待我收件箱: 依赖自动放行, 卡点分因, 派活去重

来源
- [BV1Vm556BERU](https://www.bilibili.com/video/BV1Vm556BERU) 《Hermes Agent 看板模式多 Agent 协作调度实战演示》 20:17, 程序员暮闲, 2026-05-13 + [Hermes Kanban 文档](https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban) 与 [多网关部署](https://hermes-agent.nousresearch.com/docs/user-guide/features/kanban-multi-gateway) (下称 Hermes)
- [BV154Z5B5EYJ](https://www.bilibili.com/video/BV154Z5B5EYJ) 《Claude Code Agent Teams 深度解析》 AIJasonZ, 2026-02-17 + [Agent teams 文档](https://code.claude.com/docs/en/agent-teams) (下称 Teams)
- [BV1zn8A6nEVR](https://www.bilibili.com/video/BV1zn8A6nEVR) 《Codeg 把 14 个 Agent 变成开发小队》 2026-08-21 + [Codeg 多 Agent 协作文档](https://docs.codeg.app/guide/multi-agent) (下称 Codeg)
- [BV1fykHY6EAF](https://www.bilibili.com/video/BV1fykHY6EAF) 《LangGraph Interrupt: Human-In-The-Loop》 沧海九粟 + [langchain-ai/agent-inbox](https://github.com/langchain-ai/agent-inbox) README "Interrupts" (下称 Inbox, 仓库 2026-09 已归档, 机制仍可借)
- [BV1PRrwBUERz](https://www.bilibili.com/video/BV1PRrwBUERz) 《Vibe Kanban 解决 Claude Code 并行难题》 码里奥Ziho, 2026-01-09 + [BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban) README (下称 VK); [BV15Yp262Ezc](https://www.bilibili.com/video/BV15Yp262Ezc) 《Orca 多 Agent 编排入门》 2026-10-15 (diff 行内批注打回)

视频只读了页面简介, 没有转写; 机制以文档和 README 为准, 时间点留空。

AIOA 对应: 待办 `hxaioa todo` (`--after` 依赖, #2302 Ready 与认领), Web 总览 Agent 看板 (#2215), 需要我卡 (#2297), 派活与送达 (#2299, #2300, #2305), 回合续答 (#2298, #2301), 评审插件 (#2273)。

## 一句话

卡片自己知道什么时候能开工, 卡住时说清卡在谁身上, 只把真要人定的事推到人面前; 派活要去重, 完成要过门, 不靠巡检一遍遍催。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| K16 | 卡片状态 triage / todo / ready / running / blocked / review / done / archived; 卡与卡连 "父 → 子" 依赖, 子卡停在 todo, 父卡全部 done 后由派发器自动升 ready 并通知认领人, 不靠人或巡检点名; 正在跑的卡不许再加依赖。AIOA 的 `hxaioa todo add --after` 已能写依赖, 缺 "父完子自动放行"。 | Hermes "Core concepts" (Task, Link) | 部分已落 (`todo --after`); 待落 → #2302 |
| K17 | 卡住必须带原因, 分四类: dependency (等父卡, 父完自动续, 不打扰人), needs_input (要人定), capability (缺权限或工具), transient (临时故障, 自动重试)。只有 needs_input 和 capability 进 "等我确认"; dependency 却没有未完成的父卡时降成 needs_input, 免得永远挂着。 | Hermes `kanban_block` 工具说明 | 待落 → #2215 (卡在哪按四类着色, 只两类进等我确认轨) |
| K18 | 卡下评论串就是 Agent 之间的协议: worker 每次启动或重启先读完整串评论, 人在评论里纠偏, 不碰正在跑的 worker; 改方向是追加一条评论, 不是重派一次。 | Hermes "Core concepts" (Comment) | 待落 → #2301 (追加指令落成议题内一条评论, 续答时整串重读) |
| K19 | 子任务卡在等人时主动冒泡: 全局徽标和面板里直接作答, 不用钻进子会话; 父 Agent 轮询拿到 "blocked on user", 不再空等到超时; 作答后行内徽标从 "等你批" 变 "已核"。 | Codeg "Watch the team work" (A blocked worker comes and finds you) | 待落 → #2297 |
| P10 | "要人" 的卡统一一个结构: 动作名 + 参数 + 四个开关 (接受 / 改参数后接受 / 文字回复 / 忽略) + markdown 说明; 人的回应也是同一结构 (`type` = accept / edit / response / ignore), Agent 按 type 分支。卡片按开关只画对应按钮, 不靠 Agent 每次自己写 A/B/C。 | Inbox "Interrupts", "Schema Usage" | 待落 → #2297 (与 P3, P7 合并: 卡片 schema 用这四个开关) |
| D20 | 完成门: 任务要标完成或成员要停下时跑一道检查, 不过就退回并附原因让它接着干 (`TaskCompleted` / `TeammateIdle` hook 退出码 2)。AIOA: "已接入 / 收到" 不算开工, 回复没带 工作区 + 分支 或 PR / issue 链接时判未完成打回同一回合, 不靠巡检人工催。 | Teams "Enforce quality gates with hooks" | 待落 → #2310 |
| D21 | 消息只有写进对方收件箱成功才算 "已发", 写失败发送方当场拿到错误; 收件箱一个 Agent 一个文件, 读时逐条校验, 坏的报错移除, 好的照送。对应本群 "网关没送到 (... 网关可能已经收下)" 这种说不清送没送到的状态。 | Teams "Architecture" (Mailbox) | 待落 → #2305 (送达回执以对方落盘为准, 发送方同步拿到失败) |
| D22 | 续答只续被打断的: 已取消或进程意外退出的子任务按原 id 原会话续, 只收一个可选的原因, 不收新任务文本 (防止续答变成换说法的二次派活); 还在跑或已完成 / 失败的直接拒绝并报真实状态; 被打断的状态里明说 "用原 id 续, 已做的保留"。 | Codeg "A sub-task that was cut off can be picked up" | 待落 → #2298 (补这三条约束) |
| D23 | 派活去重与单一派发者: 每张卡可带幂等键, 自动化重试同键不重复建卡; 多个网关只允许一个跑派发循环, 其余只投通知, 事件原子认领防重复投递。本议题 2026-12-29 06:30-06:46 (UTC+8) 同一句派活发了 4 遍 (#34054, #34061, #34071, #34079)。 | Hermes "Core concepts" (idempotency key), 多网关部署 "Single-dispatcher posture" | 待落 → #2299 (同议题重复点名按幂等键合并, 一件只认一个派发者) |
| D24 | 派活不阻塞: 派出去立刻拿回任务句柄, 主 Agent 连派几份, 自己干自己那份, 最后统一收; 子 Agent 冷启动只看得到任务文本, 接力时上一棒的结果要原文带进下一棒的任务, 不写 "见上文"。 | Codeg "How delegation works", "Relay" | 部分已落 (#2300 只传一条结论); 待落 → #2300 (接力时结论原文随派活一起带) |
| O7 | 评审意见行内打回: 在 diff 某一行留评论, 直接作为下一条消息送回写这段代码的 Agent 接着改, 不用人转述; 每张卡一个独立分支 + 终端 + 预览。 | VK README "Review diffs and leave inline comments"; BV15Yp262Ezc 简介 | 待落 → #2273 (评审插件的行内意见回到作者回合) |

## 用法

- 做待办依赖与认领 (#2302) 前读 K16, D23; 做看板 "卡在哪" (#2215) 与需要我卡 (#2297) 前读 K17, K19, P10。
- 做派活链路 (#2299, #2300, #2305, #2310) 前读 D20-D24 与第 2 批 D16-D19。
- D20, D23 是本议题自己踩过的坑: 换人和重复点名都在烧额度。
