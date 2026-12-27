# 评审件 (#2025, 决策包 #1818)

> 状态: 已实现 (#2025)。数据在待办行上 (`hengxin666.todo` 的 pdata `items` 行的 `review` 字段), 服务端维护; 队列, 横幅, 详情, 重点卡, 消息 chip 都是待办插件出的插件界面, Web 与安卓画同一份 JSON。

主人原话 (#25382 / #25390, 2026-12-27): "我现在看不到哪些事情等我评审、图例交没交、卡在哪, 每次都要自己翻聊天记录找, 太累了。" "我说评审、给我看、图例、效果图、定版这类话时, 这件事自动登记成评审件, 绑着我那句原话、标好等级, 进一个待我评审的队列。"

## 1. 状态表

| 状态 | 意思 | 谁能把它往下走 | 去向 |
|---|---|---|---|
| 待出图 `draft` | 主人的话登记进来, 图还没交 (第 0 版) | 负责人 `submit` (过完整性门禁) | 待评审 |
| 待评审 `pending` | 图, 链接, 负责人, 决策选项都齐, 等主人点头 | 主人本人 `approve` / `reject` (必填理由); 负责人 `retract` (必填理由) | 已点头 / 已驳回 / 待出图 |
| 已点头 `approved` | 主人在界面上点了头, 待办算完成 | 无 (终态; 实现合入后按第 4 节验收) | 无 |
| 已驳回 `rejected` | 退回原负责人, 记理由与被驳回的版本 | 负责人 `resubmit` (必填 diff, 过门禁, 版本 +1, 留上一版对比) | 待评审 |

- 任何状态都可以 `quote` (同 issue 的新原话追加进来, 最多 10 句) 与 `assign` (换负责人, 终态除外)。
- 待办状态跟评审状态: 只有已点头算完成, 其余都是没完成; 勾完成, GitHub 同步关 issue 都不让它消失 (`normTodo` 按 review 改回)。读过不等于评审了。
- 点头与驳回只有主人本人在界面上点 (`main`), Agent 经动作 `hengxin666.todo.review_item` 只能 show / submit / resubmit / retract / assign。
- 流转记录最多 40 行, 每行写谁, 做了什么, 到哪个状态, 第几版, 理由或 diff。

## 2. 登记: 关键词与等级 (L1-L3)

- 只认主人本人在群里的话 (`core.message`, 来源是 `user:<主人>`); 机器人与成员的话不登记。
- 关键词默认表 (`REVIEW_KEYWORDS`): 评审, 给我看, 图例, 效果图, 定版, 截图再定, 先出图。
- 等级默认 (`REVIEW_LEVEL_LABEL`, 决策包草拟口径, 主人未改作默认): L1 文案样式 / L2 单端一个界面 / L3 跨端·新机制·动数据。话里写了 `L几` 照写, 没写按 L2。
- 话里带 `#号` 且已有没点头的同 issue 评审件: 追加原话, 不另建; 否则新建一行待办 `rv-<原话 seq>`, 原话 seq 当 `src`, @ 到的 Agent 当负责人 (没有写 "待指派")。

## 3. 完整性门禁 (空壳不进待评审)

进待评审 (`submit` / `resubmit`) 前 `review.gate.check` 核, 缺哪项原样列出并拒:

1. 图或提案本体 (至少一张, 最多 8 张);
2. 图是能打开的 http(s) 链接 (issue / PR 的图用 `hxoa gh attach` 上传, 不引用分支文件);
3. 每张图标明 实截对齐真实 UI 或 简易示意·非权威;
4. 直接链接 (issue / PR / 评论);
5. 负责人;
6. 决策选项 (点头 / 驳回各会怎样)。

## 4. 验收规则: 1:1 同视口

点头的是图。实现合入后, 负责人按同一视口 (手机 412x915 dp, Web 同宽) 截线上图, 与批准图 1:1 并排对照验收; 简易示意·非权威的图不能当成品样子验收。详情底部常驻这一句 (`REVIEW_RULE`)。

两端对照的截图台画同一份 fixture `protocol/fixtures/plugin-view/todo-review.json` (由 `server/test/todo-review.test.ts` 写出):

- Web: `?mock=todo-review&view=queue|banner|pending|rejected|draft|focus` (`client/web/src/ui/todo/todo-review.harness.tsx`, 宽 412);
- 安卓: `AppShotsInnerTest` 的 `24-todo-review-*` (`TodoReviewShot.kt`, 412x915, 详情拉长到 1600), CI 出在 artifact `app-shots-<run>`。

## 5. 切点

| 切点 | 入参 | 结果 | `core:` |
|---|---|---|---|
| `review.register.match` | 群, seq, 主人 uid, 是不是主人本人, 原文, @ 到的 Agent | 命中与否, 关键词, 等级, 负责人, issue 号 | `matchCore` (关键词表与等级口径) |
| `review.gate.check` | uid, 标题, 合并后的 review | 缺的项 | `reviewMissing` |
| `review.transition` | 谁, 是不是主人, 动作, review, 缺的项, 理由 / diff / 原话 | 新 review 或拒绝原因 | `reviewStep` (状态表 `REVIEW_MOVES`) |
| `todo.topic.follow` (#2149) | uid, 议题 (id, 群, 标题), 原因 (点头 / 结单 / 放弃), 谁, 颁发人账号全部待办 | 要改的行 (群 + 待办输入) | 关联 = `topic` 等于议题或标题写着 `议题#N`; 点头把同议题待进行与挂起的改进行中, 结单改已完成, 放弃改放弃; 评审件行与周期待办不动 |

协议 `protocol/src/v1/todo-review.ts` (状态表, 门禁, 口径), `todo-review-view.ts` (界面拼法), `aop-points-review.ts` (切点登记); 服务端 `server/src/plugins/todo-review.ts` (登记与流转), `todo-points.ts` (切点类型), `todos.ts` 的 `setReview` (唯一写 review 的地方)。

评审件登记时原话在议题里就记下 `topic` (议题 id); 主人点头后同议题的待办与看板活经 `todo.topic.follow` 跟着动, 议题结单时经内核切点 `topic.settled` 再走一次 (#2149)。

## 6. 界面

- 看板第一个看法 待我评审: 四格计数, 按状态分栏 (待评审, 待出图, 已驳回列负责人与驳回次数, 已点头), 行上状态与等级标签, 含示意图的标 含示意。
- 其他看法顶部横幅: 有待评审时一行 "N 件等你评审", 点了切到 待我评审。
- 详情: 状态, 等级, 负责人, 版本; 原话 (点回原消息); 图 (逐张标实截 / 示意, 打开原图); 直接链接; 决策选项; 点头 / 驳回 (理由) / 撤下; 先合后审等提醒; 流转记录。
- 总览重点卡与消息 chip 带 `待评审 L3` 这类标签, 评审件在重点卡置顶。

## 7. 存量四件 (一次性种子)

`server/src/plugins/todo-review-seed.ts` + `todo-review-seed.json`: 只种进有群 `100008` 且名为 UI/UX产研大群 的部署, 种一次 (`plugin_flag` 记 `review-seed-v1`), 群里已有同 issue 的待办就挂到那一条上。

| issue | 状态 | 负责人 | 提醒 |
|---|---|---|---|
| #1736 量化功能初衷 | 待评审 L3 | agent-fa1448 | 先合后审, PR #1830 去留待主人拍板 (未等点头合入), 不当已批准, 不动 #1830 |
| #1737 插件共享 | 待评审 L3 | 网关开发-小缓 | v1 已被否, 图都是示意 |
| #1739 活动页去留 | 待评审 L2 | agent-9 | 无 |
| #1780 AOP 特化设置 | 待评审 L3 | agent-293e1c | 先合后审, PR #1836 去留待主人拍板, 不当已批准, 不动 #1836 |

## 8. 不做

- 不在两端手写评审界面; 不做独立评审页 (挂看板的 app.page 挂载)。
- Agent 不能点头或驳回, 也不能替主人在 PR 上发放行评论。
- 不自动回退任何已合入的 PR。
