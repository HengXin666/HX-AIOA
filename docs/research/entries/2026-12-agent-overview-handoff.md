# Agent 总览与交接: 要不要我, 能不能续, 只传结论

来源
- [BV1vp5e6xETa](https://www.bilibili.com/video/BV1vp5e6xETa) Claude Code agent view 介绍 (2026-12-29 起页面显示 "仅自见", 机制以官方文档为准) + [Agent view 文档](https://code.claude.com/docs/en/agent-view) (下称 文档)
- [BV1WGsi6MEJm](https://www.bilibili.com/video/BV1WGsi6MEJm) 《pstack 如何编排调度多个 Agent 协同工作?》 9:54, 2026-11-20
- [BV1A9pv6YEWA](https://www.bilibili.com/video/BV1A9pv6YEWA) 《Claude Code 推出 Projects》 2026-10-10
- [BV1Qu4s64E7D](https://www.bilibili.com/video/BV1Qu4s64E7D) 《我让电脑上的 agent 们直接对话了》 2:32, 2026-11-08 + [jazzenchen/agent-hud-open](https://github.com/jazzenchen/agent-hud-open) README (下称 HUD)
- [BV1VyN86pEPp](https://www.bilibili.com/video/BV1VyN86pEPp) 《Multica 一个面板管理多个 AI Agent》 2026-07-15 + [multica-ai/multica](https://github.com/multica-ai/multica)
- [BV1PmH46rE7X](https://www.bilibili.com/video/BV1PmH46rE7X) 《Agentboard: 让 AI Agent 自己看板干活》 2026-10-06

视频只读了页面简介, 没有转写; 机制以文档和 README 为准, 时间点留空。

AIOA 对应: Web 总览 Agent 看板 `client/web/src/ui/overview/` (#2181 等我确认轨已落, #2215 一眼看清谁在干等确认), 议题卡 `hxaioa ctx topic --set-now`, PR 事件 `server/src/hxoa/cards.ts` (`vcs.pr.event`), 原话绑定 #2169, 待办 `hxaioa ctx board`。

## 一句话

人只该被 "要我" 的事打扰; 中断能续的原地续, 不换人; Agent 之间只递一条结论, 不递整段对话。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| K11 | 总览按 "要不要我" 分组, 顺序固定: 等我回答 > 干活中 > 已结束; 行右侧挂 PR 标签, 多个 PR 时写数量并按最需要注意的那个上色 (待审, CI 挂)。 | 文档 "Read session state", "Pull request status" | 部分已落 #2181 (等我确认轨); 待落 → #2215 |
| K12 | 行摘要: 干活中最多每 15 秒从会话自身输出截一句, 不调模型; 回合结束才用小模型写一句, 长回合每几分钟重写; 卡住时显示它在问的那句。可顺手写回议题卡 "现在" (`ctx topic --set-now` 已有)。 | 文档 "Row summaries" | 待落 → #2215 |
| K13 | PR 自动挂上: 推送时 PR 还没开也行, 之后同目录再跑的 5 条 git / gh / curl 命令里反查 `gh pr view`, 查到就挂。AIOA 对没写 `Closes #N` 的 PR 按分支名反查同理。 | 文档 "Pull request status" | 部分已落 #2169 (PR 事件按 `Closes #N` 写绑定, `cards.ts` 填卡); 待落 → #2170 |
| K14 | Peek: 只看最近输出或它在等的问题, 就地回复, 不进完整对话。 | 文档 "Peek and reply" | 待落 → #2297 (与 P3 合并) |
| K15 | 分清 "进程退出但能续" 和 "卡死": 停止响应的会话打开时重启进程, 从中断处续答。本议题因 "N 分钟没动静" 一天换了续2 到续9。 | 文档 "The terminal host died or the session stopped responding" | 待落 → #2298 |
| D15 | 3 个 subagent 并行验证 (功能, 键盘, 窄屏), 主 Agent 亲自复跑关键操作; PASS 写明检查方法和范围; 交接四项: 改了什么, 验证了什么, 证据在哪, 没查什么。 | BV1WGsi6MEJm 简介 | 部分已落 #769 (独立评审节点), hxoa `ckpt verify`; 待落 → #2171 (交接四项当证据格式) |
| D16 | 协调者只看线程汇报的结果; 线程各自分支开 PR, CI 挂了自己修; 项目记忆线程间共享; 每天新开线程有上限 (200)。 | BV1A9pv6YEWA 简介 | 大半已落 (#830, #2127); 待落 → #2299 (每群每日派活上限) |
| D17 | Agent 之间只传一条结论, 不传整段对话; 消息可排队给原会话, 或发给无历史的新会话; "取消发送" 只停还没送达的, 已被接收的仍可能跑。 | BV1Qu4s64E7D 简介; HUD "Messages waiting for you" | 待落 → #2300 (与 O1 合并) |
| D18 | 指派即开工; 交付是评论贴结果; 运行中可插话纠偏; 收件箱只在要拍板时提醒。 | BV1VyN86pEPp 简介; multica README | 部分已落 (#769, #752); 待落 → #2301 (给在跑的回合追加指令) |
| D19 | 卡片放 Ready 列, Agent 自己领, 离开时继续干, 只在要确认或补信息时提醒人。 | BV1PmH46rE7X 简介 | 待落 → #2302 (`ctx board` 加 ready 与原子认领) |
| O6 | 额度光晕: 每个 Agent 一种颜色, 取它用得最多的那项配额, 70% 起黄, 90% 起红。 | HUD "Glow" | 待落 → #581 (工作中环收进组件库时加配额着色, 见该单评论) |

## 用法

- 做总览 / 看板 (#2215) 前读 K11, K12, K14; 做派活与协作 (#2299-#2302) 前读 D16-D19 与第一批 D 条。
- K15 与 D16 是本议题自己踩过的坑: 换人和重复点名都在烧额度。
