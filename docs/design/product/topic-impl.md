# 议题实现进度 (#829)

> 断点续做用: 新会话先读本文件与 `topic.md`, 再看下面 "下一步"。每完成一段就更新本文件并推到分支。

设计: [topic.md](topic.md) (已定稿, 主人 2026-12-20)。样图: `../mockups/topic.html`。

## 分段

| 段 | issue | 分支 | PR | 状态 |
| --- | --- | --- | --- | --- |
| A 协议 + 服务端 (存储, 接口, 触发包, 切点) | #830 | hxoa/oa_3-78b729ba (含设计文档) | #834 | 待审 (CI 中, 未合) |
| B CLI + 核心 skill (`ctx topics/topic`, `--topic`, 改卡) | #831 | hxoa/oa_3-topic-cli | - | 等 A |
| C Web (群流议题卡, 右栏议题页签, 议题内, @ 开成议题与锚点) | #832 | hxoa/oa_3-topic-web | - | 等 A |
| D 安卓 (同 C, 议题列表在群资料页) | #833 | hxoa/oa_3-topic-android | - | 等 A |

顺序: A 合入后 B, C, D 并行。设计文档提交 (8d37703e, a783231a, 28d95fb7) 随 A 一起合入。

## 下一步

- A (#830): 子 Agent 在 `hxoa/oa_3-78b729ba` 做 (worker 检出, 容器副本 hxoa pull), 功能阐述 + CF 额度评审评论, 开 PR 后主 Agent 审 diff 再合。
- A 合入后从 main 开 B, C, D 三个 worktree (`.hxoa-wt/topic-cli` 等), 三个子 Agent 并行。

## 记录

- 2026-12-20 01:45 设计定稿, 开始实现。
- 2026-12-20 01:50 子 issue #830 #831 #832 #833 已开。
- 2026-12-20 02:05 A 开 PR #834: 协议 `topic.ts` `aop.ts`, 服务端 `server/src/topic/`, 契约 `docs/api/topics.md`; B C D 按 topics.md 第 3 到 5 节接。
