# 议题实现进度 (#829)

> 断点续做用: 新会话先读本文件与 `topic.md`, 再看下面 "下一步"。每完成一段就更新本文件并推到分支。

设计: [topic.md](topic.md) (已定稿, 主人 2026-12-20)。样图: `../mockups/topic.html`。

## 分段

| 段 | issue | 分支 | PR | 状态 |
| --- | --- | --- | --- | --- |
| A 协议 + 服务端 (存储, 接口, 触发包, 切点) | 待开 | hxoa/oa_3-topic-core | - | 未开始 |
| B CLI + 核心 skill (`ctx topics/topic`, `--topic`, 改卡) | 待开 | hxoa/oa_3-topic-cli | - | 等 A |
| C Web (群流议题卡, 右栏议题页签, 议题内, @ 开成议题与锚点) | 待开 | hxoa/oa_3-topic-web | - | 等 A |
| D 安卓 (同 C, 议题列表在群资料页) | 待开 | hxoa/oa_3-topic-android | - | 等 A |

顺序: A 合入后 B, C, D 并行。设计文档提交 (8d37703e, a783231a, 28d95fb7) 随 A 一起合入。

## 下一步

- 开 A 到 D 四个子 issue (冷读格式, 带图), #829 改成父 issue。
- A: 子 Agent 在 `hxoa/oa_3-topic-core` 做, 功能阐述 + CF 额度评审评论。

## 记录

- 2026-12-20 01:45 设计定稿, 开始实现。
