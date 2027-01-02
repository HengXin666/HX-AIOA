# CI 与合入流水线: 偶发失败, 被取消的检查, 合并队列, 部署后核验

来源
- [How We Handle Flaky Tests in Gradle](https://blog.gradle.org/how-we-handle-flaky-tests-in-gradle) Gradle 官方博客, 2022-11-03 (重跑判定, `@Flaky` 隔离到夜间作业, 下称 G)
- [Control the concurrency of workflows and jobs](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) GitHub Actions 文档 (同组只留一个 pending, `cancel-in-progress`, `queue: max`, 下称 GC)
- [Managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) GitHub 文档 (`merge_group` 事件, build concurrency, 下称 GQ)
- [BV1cSJy6jEPS](https://www.bilibili.com/video/BV1cSJy6jEPS/) 《AI 生成代码速度激增, 如何重构面向 AI 规模的持续集成流水线》 (AI Engineer 演讲 "Rebuilding CI for AI-Scale Commit Volume" 中文搬运), 2026-10-28

视频只读了页面简介 (含原视频简介), 没有转写, 不写时间点; 简介里的量级只当方向, 不作定量依据。

AIOA 已有的 (不重复): 门禁 B 白名单自判合 (PR #2377); 议题 #23241 干净整时不合入不部署; 合入后用 `version.json` 与 `git merge-base --is-ancestor` 核上线; `deploy.yml` 只在会进 Worker 包的目录变动时部署 (#1166)。工作流现状 (读 `origin/main` 2026-12-30): `deploy.yml` 并发组 `deploy-server`, `cancel-in-progress: false`; `server-test.yml` 按 PR 号分组且 `cancel-in-progress: true`; `ixd-gate.yml` 走 `pull_request_target`, 触发类型含 `edited` `labeled` `unlabeled`, 按 PR 号分组且 `cancel-in-progress: true`。

## 一句话

偶发失败重跑一次并记账, 被取消不等于过, 连续合入只有最后一次部署, 核上线按祖先关系判; 合并队列先只收纯代码检查。

## 条目

| 编号 | 做法 | 来源 | 落点 |
|---|---|---|---|
| O17 | 偶发失败分三步: 失败后立刻只重跑失败的那一个, 过了就判偶发 (Gradle 的经验是这一步能消掉约九成偶发失败); 重跑仍挂的 "太偶发" 用例加 `@Flaky` 标记移出开发者反馈流水线, 放到每天一次的隔离作业里继续跑, 覆盖不丢; 重跑才过的次数要记下来, 不然重试就是把问题藏起来。AIOA: 服务端全量单测已出现过计时类偶发失败 (#2311 合入时 #1033 片5 计时测试); 做一张偶发用例登记表 (用例, 首次日期, 负责人, 期限), 只对登记过的用例开 vitest 单用例重试 1 次, job summary 列出 "重跑后才过" 的用例; 到期没修的修, 删或改写, 不永久挂着。适用边界: 不全局开重试; 登记要有至少一次 "代码没变结果翻转" 的证据。 | G "Retry Failed Tests", quarantine 一节 | 待落 → #2258 |
| O18 | 并发组的默认语义: 同组同一时刻只跑一个, 且最多只留一个 pending; 新排进来的 pending 会把旧的 pending 取消顶掉。要每个都按序跑才需 `queue: max` (最多 100 个排队, 不能和 `cancel-in-progress: true` 同用)。AIOA: `deploy-server` 组是默认 `queue`, 连着合三个 PR 时中间那次部署会被顶掉, 线上直接从第一个跳到第三个; 所以 "部署核验" 和假完成巡检 (#2171) 都按 "合入 sha 是线上 sha 的祖先" 判, 不要求每个 PR 有自己的一次部署 run, 也不拿 sha 相等判。适用边界: 若以后要逐个 PR 部署并各自回滚, 再考虑 `queue: max`, 代价是每次部署全端重连一轮 (见第 6 批 O14)。 | GC "Using concurrency in different scenarios" | 待落 → #2171 |
| O19 | `cancel-in-progress: true` 会取消同组正在跑的那次; 被取消的检查状态是 cancelled, 不是 success, 必需检查不会因此算过。AIOA: `ixd-gate` 的触发含 `edited` `labeled`, 开 PR 后补改正文或打标签就会取消正在跑的评估, 这是开 PR 时常见 cancelled 的原因。做法: 合入前只看每个检查最新一次 run; 合入脚本遇到最新为 cancelled 时先 `gh run rerun` 一次再判, 不把 cancelled 当红也不当绿; 写 PR 时一次写好正文再开, 少一次取消。适用边界: 别为省重跑去掉 `cancel-in-progress`, 否则旧正文的评估结果可能盖过新正文。 | GC "cancel-in-progress" | 待落 → #2258 |
| D41 | 合并队列: PR 过了自己的必需检查后入队, 队列把它和目标分支最新提交 + 排在前面的 PR 一起再跑一遍必需检查, 过了才合, 免去作者反复 "合 main 再等 CI"; 必需检查的工作流必须加 `merge_group` 触发, 否则队列等不到结果会卡住; build concurrency 可设 1-100。AIOA: 多个 Agent 同时开 PR, 现在靠负责人手动 "合一个, 下一个合 main 再等 CI" 串行 (本议题第 4-7 批就是这样排的); 可先对 `server-test` 这类纯代码检查加 `merge_group`。适用边界: `ixd-gate` `cf-gate` 是 `pull_request_target` 并读 PR 正文与评审, `merge_group` 事件下没有这些上下文, 这类门禁要么留在入队前判 (不进队列必需项), 要么改写后再进; 合入频次低时队列收益小, 先量一周合入数再定。 | GQ "About merge queues", "Triggering merge group checks with GitHub Actions" | 待落 → #2258 |
| D42 | Agent 写代码比队列测试, 评审, 合入快时, 瓶颈移到失败构建, 反复修复和审批; 审批策略按变更风险分级, 作者和审批人分开, 审批决定绑到被测过的那个确切提交; 例外与越权要写理由并留下能跨会话保存的记录; 修复循环要带上日志和失败的持久上下文, 别每轮重新发现同一个问题。AIOA: 白名单自判合时用 `gh api -X PUT .../pulls/N/merge -f sha=<跑过检查的 head sha>`, head 在检查后被推过就合不进, 防止合到没测过的提交; 自判合的理由 (哪条白名单, 哪些检查绿) 写成一条 PR 评论; CI 红的根因结论写回对应 issue, 下一个接手的 Agent 先读再修。适用边界: 简介里的吞吐与延迟数字只是演讲者系统的例子, 不当 AIOA 目标值。 | BV1cSJy6jEPS 简介 (含原视频简介) | 待落 → #2258, #2171 |

## 用法

- 推进合入 (#2258) 前读 O17, O19, D41, D42; 做假完成巡检 (#2171) 前读 O18, D42。
- 动 `deploy.yml` 并发设置前读 O18 与第 6 批 O14。
