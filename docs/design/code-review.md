# 代码评审 (Code Review) 插件设计

> 状态: 草案第 2 版 (2026-12-29), 按盲审改过。把 HX-AI-Review 搬进 HX-AIOA, 并取代独立评审节点 (#769) 的评审链路。架构图 [code-review.svg](code-review.svg)。

## 1. 目标与不做

PR 打开或推了新提交, 由云 Agent 在全新会话里审它, 结果作为行评与一条原地更新的总评回到 PR。作者能在线程里回复, 下一轮核对; 轮数有上限, 每轮能新提的问题越来越少, 每个待核对的问题每轮必须有结论, 结论必然收敛。

- 计算放在 AIOA 已有的云 Agent 账号池, 不再要每个业务仓装 Actions runner 与模型 key (HX-AI-Review 的弱点 1, 2)。
- 每轮签一把临时 ctx 令牌, 它同时是选人的颁发凭据, CLI 凭据和 hxoa 工作区凭据, 轮末吊销 (第 4 节)。
- 评审 Agent 只经通用的 `hxaioa plugin run codereview <动作>` 拿输入, 交结构化结果; 动作在插件清单里声明, CLI 不点名插件。服务端做确定性闸门再发布, 不解析模型的自由文本。
- 每仓可选上下文: 工作区 (主人 hxoa 工作区里的完整仓库) 或只看 diff。一切行为挂具名切点, 插件 `hengxin666.codereview` 经 `defineServerPlugin` 接入, 内核不点名它。
- CF 模式数据只进它自己的 D1 `REVIEW_DB`, 从不与主库或别的插件库共用; 自托管存储 v1 只留接口与契约测试。

不做:

- 规则引擎与规则编号 (HX-AI-Review 的 ARCH/STYLE/DOC 一套, 评论里的 `R-017` 由此而来)。
- 第一版不做双会话复核 (finder 加 verifier), 先靠确定性闸门, 复核以后挂在 `codereview.finding.gate` 外面; 驳回学习, context CR 出补丁, 离线回放评测, 人自己开的线程的跟踪: 后续 issue。
- 不用 `REQUEST_CHANGES` 阻断合入, 评审永远发 `COMMENT`; 要阻断由仓库自己的必需检查做。
- 不做 GitHub App, 读写 PR 用 `hengxin666.gh` 里主人的授权 (令牌要 Pull requests 写)。不共享: 仓库配置与评审记录是个人数据。

## 2. 数据形状

类型真源 `protocol/src/v1/codereview.ts`, 存储只认这些类型。4 张表全在 `REVIEW_DB`, 前缀 `cr_`, 都带 `uid` (插件数据按实例与账号分, 两个账号配同一仓库互不覆盖)。

### 2.1 cr_repo 仓库配置

| 列 | 类型 | 说明 |
| --- | --- | --- |
| uid, repo | PK | 配置它的账号, `owner/name`; 读写 PR 用这个账号的 GitHub 授权 |
| enabled | INTEGER | 关了不再开新轮, 已开的轮照常收尾 |
| context | TEXT | `workspace` / `diff`, 默认 `diff` |
| rounds | INTEGER | 轮次上限, 2 到 6, 默认 4 |
| pool | TEXT | 选人范围: 空为全部网关账号, 或一个网关分组 id |
| notes | TEXT | 本仓的评审要点, 原样进提示词, 最多 2000 字 |
| ignore, updated | TEXT, INTEGER | JSON glob 列表, 不审的路径 (锁文件, 生成物); 改动时刻 |

### 2.2 cr_run 一个 PR 的评审

| 列 | 类型 | 说明 |
| --- | --- | --- |
| uid, repo, number | PK | |
| state | TEXT | `idle` / `queued` / `running` / `final` / `closed` / `stopped` |
| head, base | TEXT | 最新看到的 head sha 与合并基 |
| reviewed | TEXT | 最近一次发布成功的那轮看的 head, 过渡 diff 的锚 |
| round | INTEGER | 已发布的轮数 (答复轮不算) |
| replies | INTEGER | 已用的答复轮次数 |
| misses | INTEGER | 连续 `expired` / `failed` 的轮数, 发布成功清零 |
| due | INTEGER | 防抖到点时刻, 0 为不排 |
| verdict | TEXT | `pass` / `changes` / 空 |
| summary, updated | TEXT, INTEGER | 总评评论 id (原地更新); 改动时刻 |

run 状态: `idle` → `queued` (排了 due) → `running` (有一轮在跑) → `idle`。到达轮次上限进 `final`; PR 关掉或合入进 `closed`; 连续 2 轮没审完进 `stopped`。三者都不再自动开轮; `closed` 的 PR 被重新打开回到 `idle`, `round` 不清零 (关了再开刷不出轮次); `stopped` 与 `final` 由主人在界面点 "再审一轮" 回到 `queued`, 计入记录。

### 2.3 cr_round 一轮

| 列 | 类型 | 说明 |
| --- | --- | --- |
| uid, repo, number, n | PK | n 从 1 起; 答复轮记 `r1` `r2`, 不占上限 |
| kind | TEXT | `full` (第 1 轮) / `follow` (第 2 轮起) / `reply` (只答线程) |
| head, prev, base | TEXT | 本轮 head, 上轮 head (`reviewed`), 合并基 |
| mode | TEXT | 本轮实际的上下文; 工作区自检没过时降级为 `diff`, 总评写明 |
| state | TEXT | `dispatched` → `submitted` → `published`; 旁路 `expired` `failed` |
| grant | TEXT | 本轮 ctx 令牌 id (第 4 节); CLI 动作按它认轮 |
| gateway, account, project | TEXT | 本轮的会话 |
| tries | INTEGER | 本轮交了几次, 闸门拒了可改后重交, 最多 3 次 |
| review | TEXT | GitHub review id, 发布幂等用 |
| meta, at, done | TEXT, INTEGER | meta 为 JSON, 可空: 文件补丁哈希 (基线丢失时用), 耗时, 闸门拒了几条 |

### 2.4 cr_finding 发现台账 (含线程映射)

| 列 | 类型 | 说明 |
| --- | --- | --- |
| uid, repo, number, fp | PK | fp 见下 |
| track | TEXT | 跟踪号: fp 前 4 位, 同一 PR 撞了再加长; 只为回复引用 |
| path, line, side | | 锚点: 新文件行号 (`RIGHT`) 或旧文件行号 (`LEFT`, 删除行) |
| window | TEXT | 锚定窗口原文 (锚定行与上下各 2 行非平凡行), 重锚时用 |
| severity | TEXT | `must` 必须改 / `should` 建议改 / `nit` 顺手 |
| title, body | TEXT | 一句话问题 (最多 60 字); JSON: why, suggestion, evidence |
| status | TEXT | 见下面状态机 |
| first, last | INTEGER | 首见轮, 最近核对轮 |
| thread, root, url | | GitHub 线程 node id, root 评论 id, `discussion_r<root>` 链接 |
| seen | INTEGER | 线程里最后看过的评论 id, 判有没有新回复 |
| ours | INTEGER | 我们最近一次 resolve / unresolve 这个线程的时刻, 认 webhook 是不是自己触发的 |
| hint | TEXT | `gh-resolved`: GitHub 上被人标已解决但不算数, 下一轮优先核对 |
| reason, reopened | TEXT, INTEGER | 关闭理由 (谁, 哪一轮, 一句话); 重开过几次, 最多 1 |

fp: sha256(path, side, 规范化锚定窗口) 前 24 位十六进制。窗口取锚定行加上下各 2 行 "非平凡行": 只含括号, 分号, 逗号, 空白或空行的行 (`}` `);` `})` 一类) 跳过不计, 空白折叠。这样 fp 不会落在一行重复的 `}` 上; 锚定行本身是平凡行时闸门拒收, 要求 Agent 锚到最近的非平凡行。

状态机 (协议 `findingStep` 一张表, 别处不判状态):

| 从 | 到 | 谁 | 条件 |
| --- | --- | --- | --- |
| open | resolved | 评审 Agent | 台账写 `resolved`, 并引用改后的行 |
| open | resolved | 主人 | 在插件界面点 "关掉" (主人登录态, 不接受 ctx 令牌); 或按第 8.4 节认定的 GitHub 手动标已解决 |
| open | wontfix | 评审 Agent | 作者在线程里给了不改的理由, Agent 核实后写 `wontfix` 加一句话 |
| open, wontfix | lost | 服务端 | 锚定窗口在新 head 里找不到, 或找到不止一处 |
| lost | open | 评审 Agent | 给出新锚 (在本轮行号表里), 窗口与 fp 随之更新, 线程不换 |
| lost | resolved | 评审 Agent | 核实那段已删或已改对, 写 `resolved` 加一句话 |
| resolved | open | 评审 Agent | 同一处又坏了, 引用当前 diff 里的行; 每条最多一次, 不算新发现 |
| 任意 | closed | 服务端 | PR 关掉 (重开时按关前状态恢复) |

`lost` 不是终态: 它与 `open` 一样进待核对清单, 必须改的 `lost` 照样让结论为需改。唯一的终态是 `closed`, 随 PR 关掉才有。`wontfix` 的条目不再核对, 但锚丢了会进 `lost` 让 Agent 再看一眼。

我们的评论都带隐藏标记 `<!-- cr:<track> -->`: 评论以主人的账号发出, 只能靠标记分清哪条是评审写的。

## 3. 存储边界

插件只经接口 `ReviewStore` (`server/src/codereview/store.ts`) 读写, SQL 只在 `d1-store.ts`。每个写方法都是条件写 (带期望状态), 重跑收敛到同一结果。

```ts
type RunKey = { uid: string; repo: string; number: number };
interface ReviewStore {
  repo(uid: string, repo: string): Promise<CrRepo | null>;
  repos(uid: string): Promise<CrRepo[]>;
  saveRepo(r: CrRepo): Promise<void>;
  dropRepo(uid: string, repo: string): Promise<void>;   // 界面删配置, 记录不动
  run(k: RunKey): Promise<CrRun | null>;
  putRun(r: CrRun, from: CrRunState | null): Promise<boolean>;
  due(now: number): Promise<CrRun[]>;
  claimRound(r: CrRound): Promise<boolean>;             // 同一 run+n 只成一次
  moveRound(r: CrRound, from: CrRoundState): Promise<boolean>;
  roundByGrant(grant: string): Promise<CrRound | null>; // CLI 动作按令牌认轮
  openRounds(): Promise<CrRound[]>;                     // 超时扫描
  ledger(k: RunKey): Promise<CrFinding[]>;
  applyLedger(k: RunKey, ops: LedgerOp[]): Promise<void>; // 一个事务
  runs(uid: string, limit: number, before?: number): Promise<CrRun[]>; // 界面
  rounds(k: RunKey): Promise<CrRound[]>;                // 界面台账详情
}
```

- CF 模式: `D1ReviewStore` 绑 `REVIEW_DB` (库名 `hx-aioa-review`), 进 `DEPLOY_HAS_KEYS` 与部署能力表。部署没有就建并写 id; 建不了插件报 "评审存储不可用" 并停开新轮, 不退回 `TEMP_MAIL_DB` 或 `WORKFLOW_DB` (主人要求不共用)。自托管容器 (workerd) 里 D1 本地模拟, 同一份代码直接能用。
- 自托管存储: v1 只有接口与契约单测 `review-store.contract.ts` (对每个实现各跑一遍, 新实现过了才算能用); 落主人 VPS 的实现, 存储选项与搬迁都是后续 issue。大块产物不进库: 渲染好的 diff 只在 Hub 内存按轮缓存, 丢了从 GitHub 重拉; 模型原文不留。

## 4. 轮会话令牌

每轮一把临时 ctx 令牌, 删掉第 1 版自造的 "本轮令牌"。颁发, 判权, 吊销全走 ctx 现有的路, 新增只有令牌上一个可选字段 `actions`。

1. 铸: 开轮时插件经 ctx 颁发核心铸令牌 T: 颁发人为 `cr_repo.uid`, 范围为插件群 "代码评审" (清单 `group`), perms 只有 `read`, `workspace` 按本轮模式, 只读工作区, `expires` 为现在加 90 分钟, `actions: ["hengxin666.codereview.submit"]`。
2. 选人: 以 T 为 `grant` 调 `ctx.dispatch.agents` (`group` 为 `pool`, 带额度) 再调 `ctx.dispatch.pick`; 可不可派只认协议 `pickBlock`, 其中工作区不通的候选已按 `wsBlockOf` 排除。再排除作者会话所在的账号与本 PR 上一轮超时的账号。
3. 派: T 绑上选中的网关目标, 经 `agent.session.send` 新开会话 `评审 owner/repo#N 第 k 轮`, 第一条是提示词 `codereview-session`: 先 `hxaioa ctx login` 登 T, 工作区模式再 `hxaioa workspaces selfcheck`。自检结果按现有切点 `agent.workspace.check` 记进 T 的 `wsCheck`; `codereview.reviewer.pick` 的后段按 `wsBlockOf(T)` 定本轮实际模式, 不通就降级只看 diff, 任务卡与总评都写明。
4. 用: Agent 的 CLI 请求带 T, 走 `/ctx/plugin-actions` (第 5 节); hxoa 工作区登录也用 T。插件动作里按 `who.key.id` (即 T 的 id) 经 `roundByGrant` 认轮, 不收入参里的轮号。
5. 收: 本轮 `published`, `expired` 或 `failed` 时 `revokeGrant(core, T, "end")`, 同 `hxaioa ctx done` 的流程; 提示词也要求 Agent 交完跑 `hxaioa ctx done`。

写动作的放行 (改 `server/src/ctx/plugin-actions.ts` 与 `server/src/plugins/api-actions.ts`, 都是通用改动):

- 现状: 外接令牌当成颁发人账号下一把只读 key, `ctxActions` / `ctxActionRun` 写死 `ro = true`, 写动作一律 403 (`cli/src/plugin.mjs:47` 的注释同此)。改成: `CtxGrant.actions?: string[]` 列出这把令牌另可执行的写动作全名。`actionsFor` 与 `runAction` 的 `ro` 从布尔改成判定 `(action) => boolean`, ctx 一侧为 "写动作且不在 `grant.actions` 里"。列表与执行同一个判定, 所以 `hxaioa plugin ls` 也能看见 `submit [写]`。
- 谁能填 `actions`: 只有服务端颁发核心, 请求体与 CLI 都不能; 颁发时校验每个动作属于发起颁发的插件, 且清单里标了 `write`。用户手动接入的令牌没有这个字段, 行为不变。
- 动作不走 `call` 路由 (`viaRoute` 按路由 `need` 判, ctx 身份只有 `events:read`), 由插件的动作处理函数实现, 切点 `plugin.action.run` 照常包在外面。CLI 不改: `cli/src/plugin.mjs` 没有群 key 时本来就走令牌口, 也不点名插件。

## 5. 流程

1. 事件进来, 全由 `hengxin666.github` 的 webhook 适配发切点, 它不知道谁接:
   - `vcs.pr.event` (扩展): action 加 `synced` (`synchronize`) 与 `reopened` (现在被 `prInput` 并进 `opened`), 加 head, base, draft, author; 类型在 `server/src/ctx/grant-points.ts:144` 与协议登记 `aop-points-flow.ts` 两处一起改。
   - `vcs.pr.thread` (新): `pull_request_review_comment` 的 `created` 记 `reply`; `pull_request_review_thread` 的 `resolved` / `unresolved` 记 `resolved` / `unresolved`, 带 sender 与 PR 作者登录名。`server/src/github/apply.ts` 的 `HANDLERS` 加这两种, webhook 订阅事件加这两项, 适配器与单测一起补。
   - 装不了 webhook 的仓库: `review-node.yml` 只签名 POST `{repo, number, head, action}` 给 `/api/v1/codereview/ping`; 它给不了线程事件, 这种仓库不开答复轮, 也不读 GitHub 上的已解决, 只靠下一次推送核对。
2. 排程: 插件在 `vcs.pr.event` 上挂 `around` 切面, 进 `codereview.run.schedule` (启用的仓库配置在内存里, 无关仓库 0 次读库): 草稿, `closed` `final` `stopped`, head 没变的跳过; `reopened` 把 `closed` 拉回 `idle`; 否则写 `due = 现在 + 2 分钟`, 用 Hub 闹钟 `codereview:due`。连推几次只审最后一个。
3. 开轮: 闹钟到点取到期的 run, `claimRound` 占位 (并发只成一次), 进 `codereview.reviewer.pick`: 铸令牌, 选人, 派, 定模式 (第 4 节)。每轮都是新会话, 不带上轮状态。
4. Agent 干活, 全部经 `hxaioa plugin run codereview <动作> [--json '{...}'|-]`, 动作在清单 `contributes.actions` 声明:

| 动作 | 写 | 入参 | 给什么 |
| --- | --- | --- | --- |
| `show` | | | 任务卡: PR 标题与正文, 关联 issue 与功能阐述, 本轮模式, 第几轮, 允许的新发现档位与预算, 待核对的跟踪号清单 |
| `diff` | | file? | 第 1 轮是带行号的全量 diff; 跟进轮是过渡 diff 加讨论串 (第 7 节) |
| `file` | | path, ref?, from?, to? | 只看 diff 模式下按需读文件, 代替 shell |
| `submit` | 是 | findings[], verdicts[] | 交结构化结果, 当场回闸门报告; 被拒可改后重交, 每轮最多 3 次 |

5. 闸门: 服务端过 `codereview.finding.gate` (第 8 节), 整份通过才与台账结论一起 `applyLedger`, 本轮进 `submitted`; 有拒收就整份退回, 带每条理由。
6. 发布 (core 里的一步, 不另设插件切点): 经 `vcs.pr.review` 用 GraphQL 建一个 pending review, 一次放进全部新行评与线程回复, submit 为 `COMMENT`; 再对要关, 要重开的线程调 resolve / unresolve 并记 `ours`; 总评经 `vcs.pr.comment` (带 edit) 原地更新, 用 `codereview.comment.render` 渲染。review 正文带 `<!-- cr:<number>:<n> -->`, 发布前先查有没有这个标记的 review, 有就只补记 id, 不重发。
7. 结论与收尾: 过 `codereview.verdict`, 按台账算 `pass` / `changes`; 需改时沿用现在的去向 (PR 正文 `作者会话: <令牌 id>` 有网关目标就把要点发回作者会话; 同一 PR 第 3 次需改告警群)。本轮 `published`, 吊销 T, run 回 `idle`, `misses` 清零。

旁路:

- 会话回复: T 的范围是插件群, 网关回复照现有归档进 "代码评审" 群, 主人可旁观, 不再吞回复。插件只在 `agent.reply.archive` 上认一种情况: 回合结束这轮还没 `submitted`, 在同一会话补一句 "还没交结果, 用 hxaioa plugin run codereview submit 提交", 只补一次。
- 超时: 每 30 分钟的 cron 把派出 45 分钟还没交的轮记 `expired`, 吊销 T, `misses` 加 1, 换下一个账号重开一次; `misses` 到 2 时 run 进 `stopped`, 总评写 "连续 2 轮没审完, 已停, 主人可在界面点再审一轮"。expired 不占轮次。
- 答复轮: 作者只回复不推送时, 最后一条 `reply` 后 10 分钟开 `reply` 轮, 只看有新回复的线程, 新发现预算为 0; 每个 PR 最多 3 次, 不占轮次上限。

## 6. 两种上下文模式

| | 工作区 (`workspace`) | 只看 diff (`diff`) |
| --- | --- | --- |
| Agent 能看到 | 主人 hxoa 工作区里的完整仓库, 只读, 用 T 登录 | 行号 diff, 加 `file` 动作按需读文件 |
| 选人条件 | `pickBlock` 可派 (含 `wsBlockOf` 通), 派后 T 自检要过 | `pickBlock` 可派 |
| 怎么拿代码 | 提示词里一句: 在工作区的仓库目录 `git fetch` 这个 PR 的 head, 在临时 worktree 里看, 看完删掉, 不改不推 | 不碰仓库 |
| 适合 | 跨文件契约, 调用方, 生成物是否跟上 | 小仓, 外部仓, 想省额度 |

仓库配置 `context` 定默认, `codereview.reviewer.pick` 的切面可按 PR 改。池里没有工作区通的账号或 T 自检没过, 本轮按只看 diff 跑, `cr_round.mode` 记实际模式, 总评细节行写明, 不静默。两种模式锚点同一套: 行评只能用 `diff` 动作给出的行号。

## 7. 行号 diff 与过渡 diff

弃用 unified diff。每行带新文件行号, 删除行用 `-旧行号` 引用 (协议 `renderNumberedDiff`, 纯函数, 输出文本与行号表 index):

```text
文件 修改 server/src/gh/client.ts (+6 -2)
@@ 80-96 行 @@ async retry(...)
  86 |     const token = this.token;
  87 +     const res = await send(token);
 -87 -     return send(this.token);
  88 |     if (res.status === 401) {
```

跟进轮的过渡 diff (协议 `renderTransitionalDiff`) 是 interdiff: 比较 `merge-base..prev` 与 `merge-base..head` 两份补丁, 只给两份之间变了的块, 被替换的旧写法并排。作者把 main 合进来时上游改动两边都有或都不在补丁里, 不会混进 "本轮改动"; 合并基变了就按新合并基重算两份。讨论串插在它锚着的块后面, `lost` 的单列并要求处理:

```text
文件 修改 server/src/gh/client.ts
@@ 本轮改动 (相对上轮 def5678 的补丁) 86-88 行 @@
  86 |     const token = this.token;
  87 +     const res = await send(this.token);
@@ 被替换的上轮写法 @@
 -87 -     const res = await send(token);
讨论 a3f9 · 第 1 轮 · 未解决 · 锚在 87 行
  评审: retry 在令牌过期后仍用旧令牌重试
  作者 @foo: 已改成读 this.token。
待重锚 (必须给新锚或关掉)
  07c2 · server/src/gh/api.ts 旧 120 行 · 锚定窗口在新 head 里找不到
```

基线丢失 (强推后旧 head 不可达): 按 `cr_round.meta` 的补丁哈希挑出变了的文件, 对它们给全量行号 diff, 新发现范围照样只限这些文件里的增删行。

## 8. 闸门与收敛

### 8.1 闸门

协议 `gateSubmission`, 纯函数, 被拒的每条带一句中文理由回给 Agent, 占重交次数:

1. 锚点必须在本轮行号表里: 新增行, 上下文行, 或 `-旧行号` 的删除行; 不能是平凡行; 路径在 `ignore` 里的不收。
2. 每条至少一句 evidence, 逐字出现在锚点所在块里 (工作区模式也可在 head 的同一文件里)。
3. 不收 "请作者确认" "建议补测试" 一类没有触发条件的条目 (词表是协议常量, 切面可改)。
4. 结论要齐: 任务卡里每个待核对的跟踪号 (`open` 与 `lost`, 答复轮只算有新回复的) 都要有一条结论, 缺一条整份拒收, 理由列出缺的跟踪号。结论只认 `still` (仍未解决, 一句话说为什么) `resolved` `wontfix` `reanchor` (只给 `lost`, 带新锚) 和 `reopen` (只给 `resolved`)。
5. 结论要有据: `resolved` 引用当前 diff 里的行, `reanchor` 的新锚过第 1 条, `reopen` 引用坏掉的行; 跟踪号必须存在。
6. 同一块不重报: 新条目落在已有 `open` / `lost` / `wontfix` 跟踪号的块 (同一 `@@` 块) 里, 或 fp 撞上已有条目, 拒收, 理由 "这一块已有跟踪号 a3f9, 补充请在结论里写或回复线程"。
7. 按轮收范围与预算 (8.2), 超出直接拒收那几条, 不替 Agent 挑。

### 8.2 范围与预算

| 轮 | 允许的新发现 | 范围 | 预算 |
| --- | --- | --- | --- |
| 第 1 轮 | 必须改, 建议改, 顺手 | 全部增删行 | 必须改加建议改 ≤ 6, 顺手 ≤ 3 |
| 第 2 轮到倒数第 2 轮 | 只收必须改 | 本轮新增或修改的行 (interdiff 里的 `+` 行) | 第 2 轮 ≤ 2, 之后每轮 ≤ 1 |
| 最后一轮 | 只收必须改 | 本轮新增或修改的行 | ≤ 1, 标 "最终轮新发现, 不再开轮" |
| 答复轮 | 不收新发现 | 有新回复的线程 | 0 |

### 8.3 收敛的保证

新发现有界: 默认 4 轮最多 6 + 3 + 2 + 1 + 1 = 13 条, 第 2 轮起只能落在作者本轮刚写的行上, 且不能落进已有跟踪号的块。旧问题不会被悄悄放过: 每轮逐条给结论 (8.1 第 4 条), 锚丢了进 `lost` 继续核对。不会无限开轮: 轮次上限, 答复轮 3 次, 重交 3 次, 重开 1 次, 连续 2 次没审完停开; 作者不推送就停在需改, 那是正常的等人。

### 8.4 人的已解决

评论与作者 Agent 往往共用主人的 GitHub 账号, 所以 "线程被标已解决" 不能当证据。只认两种:

- 插件界面 (Web 与安卓) 上主人点 "关掉", 走主人登录态, ctx 令牌一律不收, 记 `reason = 主人 · 界面`。
- GitHub 上的 `resolved` 事件, 同时满足: 前 60 秒内没有我们自己对这个线程的 resolve (`ours`), sender 是主人的 GitHub 登录名, 且 sender 不是 PR 作者的登录名 (作者 Agent 用独立账号时才分得清)。

其余的 GitHub 已解决 (包括 PR 作者就是主人账号的常见情况) 判不出是不是作者 Agent 关的, 一律只记 `hint = gh-resolved`, 条目仍是 `open`, 下一轮排在待核对清单前面, 由评审 Agent 给结论; 我们不回滚它在 GitHub 上的已解决, 只在下一轮发布时按结论 resolve 或 unresolve。

### 8.5 结论

有 `open` 或 `lost` 的必须改为 `changes` (需改), 否则 `pass` (通过, 还有建议改时写 "通过 · 2 条建议")。到达轮次上限给最终结论, 剩下的建议改标 "留待后续", run 进 `final`; 最后一轮有新的必须改时结论为需改, 总评写 "最终轮新发现, 不再开轮, 请主人决定", 由人处理。

## 9. 评论版式

不出现规则编号与等级字母, 档位用中文小标签, 跟踪号放在页脚灰字里。

行评:

````markdown
**retry 在令牌过期后仍用旧令牌重试, 第二次必然 401**

`必须改`

为什么会出错: `refresh()` 只更新了 `this.token`, 第 87 行的重试用的是进函数时取的局部 `token`。令牌过期 → 刷新 → 重试仍带旧值 → 再 401, 用户看到 "授权失效"。

建议: 重试时读 `this.token`。

```suggestion
    const res = await send(this.token);
```

<sub>跟踪号 a3f9 · 第 1 轮 · 在本线程回复, 下一轮会核对</sub>
<!-- cr:a3f9 -->
````

总评 (每个 PR 一条, 每轮原地更新; 链接是发布后拿到的 `discussion_r<root>` 真链接):

```markdown
## 代码评审 · 需改

还有 1 条必须改, 第 2/4 轮。

| 已解决 | 不改 (已说明) | 仍未解决 | 新发现 |
| :-: | :-: | :-: | :-: |
| 2 | 1 | 1 | 1 |

**必须改**
- [retry 在令牌过期后仍用旧令牌重试](https://github.com/o/r/pull/12#discussion_r1987654321) · `server/src/gh/client.ts:87` <sub>a3f9</sub>

**建议改**
- [分页游标为空时会多请求一页](https://github.com/o/r/pull/12#discussion_r1987654400) · `server/src/gh/api.ts:120` <sub>07c2 · 本轮新发现</sub>

<details><summary>顺手 2 条 (见行评)</summary>

- [日志前缀少一个空格](https://github.com/o/r/pull/12#discussion_r1987654410) <sub>5d10</sub>
- [注释里的函数名过时](https://github.com/o/r/pull/12#discussion_r1987654420) <sub>e2a7</sub>
</details>

<details><summary>本轮已解决 2 条</summary>

- 超时没清定时器 <sub>5b1e</sub>
- 重复注册监听 <sub>c0d4</sub>
</details>

<details><summary>不改 (作者说明成立) 1 条</summary>

- 错误码写成 200: 网关约定所有业务错误走 200 加 code <sub>9e21</sub>
</details>

<sub>模式: 工作区 · 评审 Agent: 评审-白泽 · 用时 6 分 12 秒 · 看的提交 abc1234..def5678</sub>
<!-- hx-aioa-codereview -->
```

顺手只放折叠段, 最多 3 条, 没有就不出这一段, 不进计数表也不影响结论; 待重锚的条目列在 "仍未解决" 下并注 "待重锚"。线程回复只写一两句, 如 "看到改成读 `this.token` 了, 这条关掉。" 并随发布把线程标为已解决。

## 10. 切点清单

插件自己的切点用自己的命名空间 `codereview.*`, 登记在协议 `aop-points-codereview.ts`, v1 只留 5 个。不用 `review.*`, 那是待办评审件 (#2025) 已占的命名空间。

| 切点 | 入参 | 结果 | core: |
| --- | --- | --- | --- |
| `vcs.pr.event` (扩展) | 原字段, action 加 `synced` `reopened`, 加 head, base, draft, author | cards | 不变; 本插件挂 `around` 排程后 `next()` |
| `vcs.pr.thread` (新) | users, repo, number, kind, thread?, root?, commentId?, sender, prAuthor, body?, at | handled | 不处理; 本插件认是自己的线程就记回复或已解决 |
| `vcs.pr.read` (新) | uid, repo, number, base?, head | meta, files[{path, status, patch, prev}], truncated | 不知道; gh 插件一层以 uid 的授权读 |
| `vcs.pr.file.read` (新) | uid, repo, ref, path | text? | 同上; 行段由 `file` 动作截 (一次最多 400 行) |
| `vcs.pr.threads.read` (新) | uid, repo, number | threads[{id, root, path, line, outdated, resolved, comments}] | 同上, GraphQL |
| `vcs.pr.review` (新) | uid, repo, number, commit, body, marker, comments[], replies[], resolve[], unresolve[] | reviewId?, threads{track: {id, root, url}}, posted | 不发; gh 插件一层用 GraphQL pending review |
| `vcs.pr.comment` (扩展) | 原字段加 edit? (评论 id) | posted, url?, id? | 不发; core 从 `workflow/points.ts` 搬到 `server/src/vcs/points.ts` |
| `codereview.run.schedule` | event, config, run? | due?, skip?, reopen? | 读内存里的仓库配置; 跳草稿, 已停, 到顶, head 未变; 防抖 2 分钟 |
| `codereview.reviewer.pick` | uid, repo, number, n, mode, pool, exclude[] | grant?, token?, name?, mode, why? | 铸 T, `ctx.dispatch.agents` + `ctx.dispatch.pick`, 限 pool, 排除上一次没审完的账号, 绑目标, 要工作区没接上降为 diff; 不派会话: 开轮先把 T 记进轮再经 `agent.session.send` 发, 自检没过由 `agent.workspace.check` 上的切面降级 |
| `codereview.finding.gate` | round, submission, index, ledger | accepted[], rejected[{item, why}], ops[] | 协议 `gateSubmission` |
| `codereview.comment.render` | finding 或 summary, round, kind | markdown | 协议 `renderLineComment` / `renderSummary` |
| `codereview.verdict` | run, round, ledger | verdict, route | 协议 `crVerdict`; 去向 done / rollback / alert / final |

diff 渲染是纯函数, 发布与 `vcs.pr.review` 重复, 都不设切点。别的插件仍可在 `codereview.finding.gate` 外面挂复核会话, 或在 `codereview.comment.render` 外面换版式。

## 11. 与独立评审节点的关系

演进而不是另起: 独立评审节点 (#769) 的触发, 开会话, 发回作者会话都留着, 换成插件; 交接物大包与解析自由文本两段删掉。新链路跑通的同一波删旧的 (先迁调用方再删旧接口, 不留兼容层):

| 现在 | 去向 |
| --- | --- |
| `tools/review-node.mjs` 组 60 KB 交接物 | 缩成签名 ping, 数据由服务端拉 |
| `/api/v1/workflow/review`, `server/src/workflow/hook.ts` | 删, 换插件路由 `/api/v1/codereview/ping` (同一个 `WORKFLOW_HOOK_SECRET`, env.md 改归属) |
| `vcs.pr.comment` 的 core (`server/src/workflow/points.ts:55`) 与它在 `aop-points-flow.ts` 的登记 | 先搬到 `server/src/vcs/points.ts`, 登记的 core 指向新文件, `hengxin666.gh` 的 `pr-comment.ts` 不动 |
| `agent.workflow.start` `verdict` `route` 与 `workflow/points.ts` 余下部分 | 删, 换 `codereview.*` |
| `WfStore`, 表 `aioa_wf_run`, 迁移里的 `wf_run` 一项 | 删; 旧表是历史运行记录, 删表那一步先问主人 |
| 协议 `WfHandoff` `parseWfHandoff` `parseReview` `reviewComment` `WF_DIFF_MAX` | 删; `reviewRoute` 并进 `crVerdict` |
| 提示词 `workflow-review` `workflow-rollback` | 换 `codereview-session` `codereview-rollback`; 主人对旧 id 的覆盖不会自动搬, 发布时告诉主人 |
| `agent.reply.archive` 的 core 先调 `reviewArchive` | 删, 插件在这个切点上挂切面 (只做 "没交结果" 补一句) |
| `docs/features/review-node.md`, 根 `AGENTS.md` 的独立评审节点一条 | 换 `docs/features/code-review.md`, 改那一条 |

用户工作流 (`aioa_flow` 与 `aioa_flow_run`) 不动, 仍在 `WORKFLOW_DB`。HX-AIOA 自己原来评审时查的切点, 关联面写进它的 `cr_repo.notes`; 交互评审与 CF 额度评审两段不再由评审 Agent 写, 已有必需检查 `ixd-gate` 与 `cf-gate` 管着, 碰计费面的风险在 notes 里要求按 `tools/cf-gate-rules.json` 当作发现提。

## 12. CF 额度

D1 写行按 "行 × (1 + 索引数)" 算 (cf-baseline.md 的口径), 4 张表各 1 到 2 个索引, 按 ×3 估。

| 指标 | 每轮 | 按每天 50 轮 | 占免费额度 |
| --- | --- | --- | --- |
| Worker 请求 | webhook 1 到 3 + CLI 约 10 | 约 650 | 0.7% (10 万) |
| Hub DO 请求 | 同上 | 约 650 | 0.7% (10 万) |
| D1 写行 (REVIEW_DB) | run 3, round 4, 台账 ≤ 13 新增加 ≤ 13 更新, 共 ≤ 33 行, ×3 ≈ 100 | ≤ 5000 | 5% (10 万) |
| D1 读行 | CLI 每次几行, 台账 ≤ 50 行 | ≤ 1 万 | 0.2% (500 万) |
| Hub SQLite 写 | 闹钟 1 到 2 | ≤ 100 | 0.1% |

最费路径是频繁强推: 防抖 2 分钟兜住。连续 2 轮没审完就停, 不会无限重派。全在 10% 红线内。

## 13. 切片

每片单独一个 PR, 单独能验, 前一片绿了再做下一片。

| 片 | 做什么 | 文件 | 做完是指 |
| --- | --- | --- | --- |
| S1 | 存储与插件骨架 | `server/wrangler.toml`, `docs/deploy/env.md`, `protocol/src/v1/deploy.ts` (`DEPLOY_HAS_KEYS`), 部署建库一步, `protocol/src/v1/codereview.ts`, `plugins/hengxin666.codereview/plugin.json`, `server/src/codereview/{plugin,store,d1-store,schema}.ts`, 登记表两行 | 插件能启用; 4 张表主键都带 uid; `schema` 在 Hub init 建表一次 (`node tools/e2e-init-ddl.mjs` 过); 契约单测对 D1 全绿, 含并发 `claimRound` 只成一次, `applyLedger` 中途失败不留半截, 两个 uid 配同一仓库互不覆盖; `gen-docker-config --check` 过 |
| S2 | 行号 diff | `protocol/src/v1/codereview-diff.ts` 与单测 | 新增, 修改, 删除, 改名, 二进制, 无换行结尾, 超大文件各一条用例; 行号表能反查每个锚点; 非平凡行窗口与 fp 单测 (含满屏 `}` 的文件); 3 个真 PR 的补丁做快照 |
| S3 | 清单动作与令牌放行 | 清单 `contributes.actions` (show/diff/file/submit), `server/src/codereview/actions.ts`, `CtxGrant.actions` (`protocol/src/v1/ctx.ts`), `server/src/ctx/plugin-actions.ts`, `server/src/plugins/api-actions.ts` 的 `ro` 判定 | 带 `actions` 的令牌能 `hxaioa plugin run codereview submit -`, 普通外接令牌仍 403; `plugin ls` 显示 `submit [写]`; 请求体塞 `actions` 无效, 别的插件的写动作填不进; 令牌吊销, 错轮, 超 3 次交各回中文报错; 插件停用时说 "代码评审没启用"; CLI 无改动 |
| S4 | 事件, 排程与开轮 | `server/src/github/{apply,vcs-points}.ts` (`synced` `reopened`, `pull_request_review_comment`, `pull_request_review_thread`), `grant-points.ts` 与 `aop-points-flow.ts` 的 `vcs.pr.event` 类型, 新切点 `vcs.pr.thread`, webhook 订阅说明, `server/src/codereview/{schedule,dispatch}.ts`, `server/src/prompts/codereview-session.md`, `prompt-defs.ts`, `gen:prompts` | 推一个提交 2 分钟后新开会话, 标题与选中的账号对; 连推只开一轮; 重开的 PR 回到 idle 且轮数不变; 线程回复与已解决都进 `vcs.pr.thread`; 工作区模式自检没过时降级并记下; Agent 用 T 能读到任务卡; 轮末 T 已吊销 |
| S5 | 闸门与发布, 删旧链路 | `protocol/src/v1/codereview-gate.ts`, `codereview-text.ts`, `server/src/gh/pr-review.ts` (`vcs.pr.read` `file.read` `threads.read` `review`), `server/src/codereview/publish.ts`, `server/src/vcs/points.ts` (搬 `vcs.pr.comment` core); 删第 11 节表里的旧代码 | 闸门单测覆盖 8.1 每一条, 尤其缺结论整份拒收与同块拒收; 测试仓真 PR 上一次发出行评与总评, 建议块落在对的行, 总评链接可点; 发布中途杀掉重跑不重复发; `check:aop` 只降; 旧链路单测删掉或改成新契约 |
| S6 | 过渡 diff 与收敛 | `renderTransitionalDiff` (interdiff), `findingStep`, `crVerdict`, 8.4 的已解决认定, 答复轮, 超时 cron 与 `stopped` | 测试 PR 上走满 4 轮: 中途合进 main 不污染本轮改动, 锚丢了进待重锚并被处理, 作者 Agent 用主人账号标已解决不算数, 最后一轮的新必须改给需改; 回放单测证明新发现数不超过预算表; 连续 2 次超时进 `stopped` |
| S7 | Web 与安卓看评审 | `server/src/codereview/views.ts`, 清单 `views` 与 `mounts` (`app.page`) | 仓库配置 (启用, 模式, 轮次, 选人范围, 要点) 能改; 每个 PR 一行看轮次, 结论, 待解决数, 点进去看台账; 主人 "关掉" 与 "再审一轮" 能用且 ctx 令牌调不动; `expectView` 通过, 与主应用同类页并排截图看不出两套 |

每片 PR 都带功能阐述的 `### 切点`, 碰计费面的带 `## CF 额度评审`。S1 与 S5 动 wrangler 绑定与删表, 部署前确认。
