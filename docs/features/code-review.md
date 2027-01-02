# 代码评审 (hengxin666.codereview)

> 状态: 闸门与一次发布 (#2273 S5), 过渡 diff 与逐轮收敛 (S6), 界面 (S7, r8 加选人分组与评审要点; #2621 重做成指标, 收敛图, 仓库卡与局部更新)。设计见 [design/code-review.md](../design/code-review.md)。

PR 打开或推了新提交, 云 Agent 在全新会话里审它, 结果由服务端核对后作为一个 review (行评) 与一条原地更新的总评回到 PR。取代原来的独立评审节点 (#769, Actions `review-node` 组交接物, 回复切段发评论), 旧链路的代码已删。

## 流程

1. `hengxin666.github` 的 webhook 发 `vcs.pr.event`; 插件在仓库配置启用时防抖 2 分钟排程 (`codereview.run.schedule`)。
2. 到点开轮: 铸本轮令牌 (只读, 只放行 `submit`), 在选人范围里选一个可派的云 Agent (`codereview.reviewer.pick`), 排除上一次没审完的账号与 PR 正文 `作者会话: <令牌 id>` 所在的账号, 新开会话发提示词 `codereview-session`。
3. Agent 经 `hxaioa plugin run codereview show / diff / file` 拿任务卡与带行号的 diff, 用 `submit` 交结构化结果。
4. 闸门 (`codereview.finding.gate`, 协议 `gateSubmission`): 锚点要在本轮行号表里且不是平凡行, evidence 要逐字在锚点那块里, 不收没有触发条件的条目, 待核对的跟踪号结论要齐, 结论要有据, 同一块不重报, 按轮收档位与预算。整份通过才进台账, 否则整份退回并给每条理由, 每轮最多交 3 次。
5. 发布: 经 `vcs.pr.review` 用 GraphQL 建一个 pending review, 一次放进全部新行评与线程回复, 以 `COMMENT` 提交, 再 resolve / unresolve 线程; review 正文带 `<!-- cr:<PR 号>:<轮> -->`, 重跑时已有带它的 review 就不重发。总评经 `vcs.pr.comment` (带 `edit`) 原地更新, 版式走 `codereview.comment.render`。
6. 结论 (`codereview.verdict`): 有待核对的必须改为需改; 需改且 PR 正文写了作者会话时把总评发回作者会话 (提示词 `codereview-rollback`); 到轮次上限给最终结论不再开轮。轮记 published, 收回本轮令牌, run 轮数加一, 记下审过的提交, 清零连续没审完; 期间推了新提交按新 head 再排。
7. GitHub 没发成的轮留在 submitted, 每 30 分钟的扫描重发; 派出 45 分钟没交的轮记超时换人, 连续 2 轮没审完停开, 总评写明原因。

## 界面

入口: 插件页 (侧栏 代码评审)。界面由服务端拼 Kit 节点树, Web 与安卓照树画; 每块一个稳定 key, 按钮只回动到的那几块 (`ViewReply.patch`), 不整页刷新; 只有总览与台账详情互跳回整页。

总览从上到下:

| 块 | key | 内容 | 哪些按钮会换它 |
| --- | --- | --- | --- |
| 指标行 | `cr-kpi` | 启用仓库, 评审中, 结论需改, 结论通过 | 保存 / 开关 / 删除仓库, 停止 / 再审 |
| 收敛与结论 | `cr-trend` | 两张等高的卡: 逐轮收敛 (最近交过结果的各轮, 按轮次把所有 PR 的新开与判已解决条数加起来的堆叠柱), 结论分布 (每个仓库的 PR 按通过 / 需改 / 还没有) | 无 (数据变了随界面重取) |
| 评审仓库 | `cr-repos` | 一个仓库一张等宽等高的卡: 开 / 关标签, 头部 "关闭 / 打开", ⋯ 里删除; 上下文, 轮次上限, 派给哪个云 Agent 分组, 评审中几个 PR, 评审要点字数; 卡底 "编辑 <仓库名>" 弹层 (带现值)。最后一张 "添加仓库" 卡: 添加弹层与两份评审提示词入口 | 保存 / 开关 / 删除 / 编辑仓库 |
| PR 评审 | `cr-runs` | 按仓库分组 (组头 评审中 n / 共 m), 每行 `#号 标题`, 状态标签, 小事实固定顺序 轮次 x/y, 结论, 更新, 评审 Agent (最近一轮派给谁); 点开有轮次进度, 台账详情, 停止评审或再审一轮 | 停止 / 再审 |

分组下拉列账号每个网关的分组 (切点 `codereview.pool.options`; 选 "全部账号" 为不限, 选了只在这个分组连同子分组里选人, 组里没人可派这一轮就不开, 不退回组外); 本仓评审要点最多 2000 字, 原样进提示词 `codereview-session` 与任务卡。两份提示词入口打开全局提示词页的 `codereview-session` / `codereview-rollback` (Web `#/me/prompts/<id>`, 改了对所有仓库生效)。

台账详情 (点 PR 行的 "台账详情"):

| 块 | key | 内容 | 哪些按钮会换它 |
| --- | --- | --- | --- |
| 条目头 | `cr-pr-head` | PR 名, 标题, 状态与结论标签, 已审 x/y 轮, 待改, 最近提交, 更新; 停止评审或再审一轮, 返回 | 停止 / 再审 |
| 各轮 | `cr-pr-rounds` | 时间线, 一轮一步 (已发布完成, 进行中 / 已交待发布在做, 超时 / 没开成出错), 次行 类型 · 上下文 · 评审 Agent · 提交 · 状态与原因 | 停止 / 再审 |
| 逐轮收敛 | `cr-pr-conv` | 每个编号轮一格的堆叠柱: 新开 = 首次出现在这一轮的发现, 解决 = 已解决且最后一次核对落在这一轮的发现 (同 PR 总评的口径) | 无 |
| 发现 | `cr-pr-find` | 必须改 / 建议改 / 顺手 三组, 组头带待改数与总数; 待改在前, 已解决变淡排后; 有线程的行点开是 "跳到 GitHub 行评" | 无 |

总览的评审 Agent 与逐轮收敛来自一条查询 (`ReviewStore.recentRounds`, 走 `cr_round (uid, at)` 索引, 最近 200 轮, 只取 meta 里的 Agent 名与两个条数), 不逐个 PR 读。

## 逐轮收敛

- 跟进轮的 `diff` 是过渡 diff (协议 `renderTransitionalDiff`): 比 合并基..上轮 与 合并基..本轮 两份补丁, 只给变了的行, 被替换的上轮写法并排, 讨论串 (`vcs.pr.threads.read`) 插在锚着的块后面, 待重锚的单列。作者把主线合进来不算本轮改动。新发现只能锚在本轮改的行上; 上轮提交读不到 (强推) 时按补丁哈希挑出变了的文件给全量行号 diff。
- 台账状态只经协议 `findingStep` 一张表: 开跟进轮前在新提交里重找锚定窗口, 找不到或不止一处进 `lost` (待重锚, 照样算待核对); PR 关掉全进 `closed`, 重开按关前状态恢复。
- 答复轮: 作者只在我们的线程里回复不推送时, 最后一条回复 10 分钟后开 `r1` `r2` (每个 PR 最多 3 次, 不占轮次上限), 只核对有新回复的跟踪号, 不收新发现; 我们的回复带隐藏标记 `<!-- cr-reply:<跟踪号> -->`, 不算新回复。
- GitHub 上被标已解决 (评论与作者 Agent 常共用主人账号, 分不清谁关的) 只记 `gh-resolved`, 条目仍待核对, 下一轮任务卡里标出来优先核对。

## 前提与限制

- 部署要绑 `REVIEW_DB` (见 [deploy/env.md](../deploy/env.md)); 没绑时插件安静不开新轮。
- 仓库配置人要启用 GitHub 授权插件并放行仓库, 令牌要 Pull requests 写; 主人在同一 PR 上留着没提交的 review 草稿时 GitHub 只许一份, 评审发不出去, 提交或删掉草稿后扫描重发。
- 没装 webhook 的仓库暂不支持 (设计里的签名 ping 入口没做)。
- 旧独立评审节点的表 `aioa_wf_run` 还留在 `WORKFLOW_DB` 里, 只停了代码, 删不删等主人定; 提示词页对旧 id `workflow-review` / `workflow-rollback` 的覆盖不会搬到新 id, 要的话在 `codereview-session` / `codereview-rollback` 上重写。
