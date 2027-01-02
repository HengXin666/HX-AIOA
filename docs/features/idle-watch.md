# Hub 检测与升级 (含无人干活对账) 与额度回填 (#1783, #2421)

主人原话 (2026-12-26 MuseFlash 总群 #24887): "现在怎么又没有任何 Agent 在工作了? 你能不能搞个提醒或者什么的, 反正你自己想办法。" "为什么现在开了那么多议题, 他完成了你又不结, 还是说根本就没完成"

## 无人干活提醒调度方

- 时机: 搭半小时 cron (`server/src/cron.ts` `halfHourly`), 不新增定时器。
- 扫什么 (切点 `ctx.idle.scan`, core `server/src/ctx/idle-run.ts` `scanCore`, 判定 `server/src/ctx/idle-watch.ts` `idleJudge`): 主人有桥接或调度令牌 (有 `dispatch` 权限的外接令牌) 的群里的进行中议题。
  - 议题里没人在干活且 30 分钟 (`IDLE_AFTER_MS`) 没动静: 卡点, 原因按已有记录写 (叫不醒, 出错原因, 空闲, 派活失败四类 策略拒接 / 工作区没开 / 没额度 / 超时没回应, 都没有就写 "议题里没有接入的 Agent")。
  - 后面接 "空闲可点名: A (议题 #x), B (群里待命)" (#1853): 同群空闲的接入, 本议题的在前, 有回合在跑的不列, 最多 `IDLE_SPARE_MAX` (5) 个; 只摆清谁空闲, 由派活的人在议题里 @ 它; 名单不进去重键。带前置的看板行由下面的推进器自动派 (#2424), 这里只剩推进器派不出去的。
  - 桥接待报到超时 (送达后 15 分钟没报到, 人员池记超时未回复, 不算忙, #1853): 这里单列成卡点; 判卡点前先自动换人 (`server/src/ctx/auto-swap.ts`), 提醒里是换过之后的样子。
  - 看板 (#1062) 进行中, 负责人是桥接 Agent 且已空闲 30 分钟。
  - 议题关联链接里的 GitHub issue / PR 全部已关闭或合入: 提示可结单 (主人的 GitHub 授权, 每批 40 个一次 GraphQL), 不自动结。
  - 整站没有一个 Agent 在干活时, 提醒首行写明。
  - 等主人评审 / 本人动作 (#27783, #2423 起只读字段): 议题的结构化字段 `state` 是 `wait_owner` (等主人评审) 或 `wait_external` (等主人本人或外部动作) 时不算卡点, 单列在提醒末尾 "等 <主人> 评审或本人动作 (不算停滞, 不用派活):" 一段, 每件一行带决策链接 (议题挂的链接与交付 `delivery` 的链接, 最多 3 个, 都没有写议题号); 不报没人干活, 不列空闲可点名, 不提示结单, 不 @ 任何人, 不算进 "整站没人干活"。判定走切点 `topic.wait.of` (core 协议 `topicWaitCore`, 服务端 `server/src/topic/track.ts` `topicWait`), 只看 `state`, 不再解析 "现在" 一栏: "现在" 里写 "【待评审】" 而 `state=doing` 的照常判停滞。#27783 / #28936 两轮补的 "现在" 文本正则 (`idleWaitOf`) 已删, 老议题由一次性脚本 `tools/topic-state-backfill.mjs` 按旧正则推一次写成 `state` (默认只预演并出按群与 state 的数量, `--json` 机读; `--apply` 才写, 写前逐个复核已有 state 就跳过, 每写一个记一行回滚日志, 默认 `$XDG_STATE_HOME/hxaioa/topic-state-backfill/`; `--rollback <日志>` 只还原仍是回填写的值, 写前为空的还原成 `doing` (对账只认 `wait_*`, 与空等价), 同样默认预演, #2540); 每天的交接量化报告工作流顺带放一份预演产物。看板行挂了议题 (`topic`) 且那个议题在等主人的不报假进行中, 不再看看板行标题。主人点头后把 `state` 改回 `doing` (`hxaioa ctx topic <id> --state doing`), 下一轮恢复正常判定。去重同卡点, 键 `wait:<议题>:<review|external>`, 3 小时一次。
  - 等主人的议题里没报到 / 没开工的桥接不自动换人 (对账前的 `swapLate` 与盯梢落定的 `swapUnstarted` 都跳过, #27783: 点头前不占人)。
- 送给谁 (切点 `ctx.idle.alert`, core `alertCore`): 每群一条, 以 "调度提醒" 身份发静音消息 (路由 quiet, 不推送), 只 @ 调度方, 依次取第一个有的: 议题卡上的负责人 `owner` (#2423; 租约过期时取 `parent`, 只读不改卡); 这个议题里最近真派活的人 (#1918, 桥接最近一回合那条 @ 的发送者, 是还在的外接令牌, 不是它自己; #28936 起排到开启人前, 最近派活的才是当前负责人); 议题开启人 (调度令牌, 不是桥接干活的); 本群的调度令牌 (非桥接, 有 dispatch, 群范围); 本群里派过活的人。看板行 @ 派活方。一个调度方都没有就不发 (进送达簿 `no_dispatcher`), 从不 @ 主人。
- 认当前身份 (#28936, `idle-watch.ts` `staleOf`): 每层候选先认一遍, 失效的不 @, 一层全失效往下一层找。失效分四种: 令牌过期或已收回 (gone); 同一网关 Agent (target 的 gateway + agentId) 后来又颁了新令牌 (superseded, 改 @ 最新那把, 如 NeKo-PM 换成 NekoPM总监); 收不到调度提醒的 @ (deaf: 没报到, 只读, 不收主人的 @); 一天 (`IDLE_DORMANT_MS`) 没用过令牌 (dormant)。看板行的派活方同样认, 失效时改 @ 本群调度令牌。每轮没 @ 的失效身份写进送达簿 `stale` (名字, 原因, 改 @ 了谁), `hxaioa ctx idle` 打成 "不 @ X | 已换新令牌, 改 @ Y"。原来只认 "令牌还没过期", 被顶替的旧令牌没过期就一直被 @, 真负责的人收不到。#1918 线上手动触发看到 13 个卡点全是 `no_dispatcher`: 本群派活的 NeKo-PM, 4B-Muse之王 一类是桥接进来的云 Agent, 原来一律不算调度方, 这才是 08:00 那轮一条没发的原因。
- 发送身份 (#2053): 消息只带来源 `system:idle`「调度提醒」, 不带主人的 `by`, 两端按来源画系统发送者, 不是主人头像也不是主人那端的 "我发的"。原来 (#1783 起) 借主人 `by` 让 @ 能叫醒只认颁发者的调度方令牌, 结果显示成主人本人在 @ 人; 现在点名权限放在 `bots.ts` `senderUid`: 来源是 `system:idle` 的按主人算, 只用于 @ 触发判定与转发, 不进消息本身。
- 去重 (#2299, 调研 D26 "巡检结果没变就不叫醒, 6 小时保底"): 同一卡点同一原因一直没变就不再 @ 调度方 (不起回合), 过 6 小时 (`IDLE_REPEAT_MS`) 保底再送一次; 这一轮已经没有的卡点当场清掉它的记录, 之后再出现算变了, 下一轮马上送。记录是一条 DO KV `idle_watch_sent`, 发了提醒或有键清掉时才写。#1918 起 idle 卡点的键带上有没有 "空闲可点名" (`:可点名`, 名单本身不进键): #1905 部署前提醒过的同一卡点键与部署后一样, 当时 3 小时去重窗内带可点名的新提醒被吞掉, 是 08:00 那轮搜不到 "空闲可点名" 的原因之一。
- 送达簿 (#1918): 每轮 (cron 或手动) 写一条进 DO KV `idle_watch_log` (最近 `IDLE_LOG_MAX` 48 轮, 新的在前): 卡点几个, 送了哪个群, 消息 seq, @ 了谁 (名字), 含哪些卡点; 没送的写原因 (`dedupe` 3 小时内提醒过, `no_dispatcher` 没有调度方可 @, 原来这类直接滤掉不留痕)。
- 影子事件 (#2423, 只记不判): 每轮送达簿多一段 `topicShadow` (与 #2421 Hub 检测的 `shadow` 分开): 负责人租约本该到期交回的议题 (`lease`: 议题, 负责人, 过期多久, 本该交回给谁; 切点 `topic.owner.lease`, 恒不改负责人) 与每个进行中议题距上次真进展 (`lastProgressAt`, 只有 state / 验收结果 / 交付变了才算, 切点 `topic.progress.mark`) 多久 (`progress`)。租约时长, 心跳间隔, 停滞时长都等 L0 (#2420) 的分布报告再定, 之前停滞照旧按 30 分钟没动静判, 这一段只给看数。
- 手动触发 (#1918): `hxaioa ctx idle` 读送达簿, `hxaioa ctx idle --run [--force]` 当场跑一轮 (经同一 idleRound, 记成令牌名), `--force` 跳过去重但照样记进去重; 接口 GET / POST `/api/v1/ctx/idle`, 要 dispatch 且只认主人颁发的令牌, 每分钟最多跑 2 次。

## 推进器与护栏 (#2424)

主人原话 (2026-12-30, #2417): "我想要的是, 我干涉少, agent 自己就能持续干活, 不需要我介入. 至少能一直这样 12h+"

- 推进器 (`server/src/ctx/advance.ts`, 对账判卡点前跑): 派活方看板行 (有 `leadId`) 待开工, 带前置 `after` 且都 `done` (完成按验收路径写, #2422), 议题没有有效负责人租约, 不在等主人, 预算没熔断, 就是可派 (切点 `ctx.advance.plan`); 用派活方的令牌列人员池, 按 `ctx.dispatch.pick` 的排序选人 (`ctx.advance.pick`, 同一轮不派给同一个人), 经 `ctx.dispatch.send` 发 (`ctx.advance.send`), 成了把看板行写成 负责人 + 进行中, 以 "推进器" 在群里说一条 "已派「B」给 X (因为前置「A」已完成)"。没前置的活与生活类待办不进, 仍由派活的人点名。派活方颁发人名下的本地 Agent (#2492) 也进候选 (阻塞 / 离线 / 能力不够的不选), 结果行只记 `local` (本来会派给谁), 开关为 on 也不真派给本地; 本地 Agent 的影子换人与按失败分类的计数随这一轮写进送达簿 (`localSwap` / `localFails`); 失联判定接心跳超时 (listen 长连 ping 的时刻, 连上与状态上报取最新): 每轮记各本地令牌静默多久 (`localBeats`), 主人设置 `ctx.local.lost.after` (毫秒) 配了才判失联, 失联的不进候选, 记 `lost` 归 `timeout`, 两端人员池显示 "失联"; 阈值等 L0 报告, 不拍数。
- 先影子后生效: 主人设置 `ctx.advance.mode` 为 `shadow` (默认, 只把 "本来会派给谁" 记进送达簿 `advance`, 不发) 或 `on`。`hxaioa ctx idle` 打成 "推进器 (影子): 本来会派「B」 → X"。
- 停滞指纹 (`server/src/ctx/stall.ts`, 切点 `ctx.stall.judge`): hxoad 心跳带上的工作树 diff 哈希, 测试通过数, 工具调用序列哈希 (`ProgressAgentEvent` 可选 `diffHash` `testsPassed` `toolSeq`) 只记内存, 对账时末尾连续不变的记成候选进送达簿; 连续几次算停滞等量化报告 (#2420) 定, 主人设置 `ctx.stall.after` 配了才判, 不改任务状态。原来 30 分钟没动静的时长判定不变, 是没指纹时的兜底。
- 单任务预算 (`server/src/ctx/budget.ts`, 切点 `ctx.budget.check`): 议题卡写了 `budget` (#2423 字段: `turns` / `tokens` / `until`) 才记, 每个议题范围桥接的回合落定记一回合 (一条 DO KV `advance_budget`, 只记有预算的议题); 超了转 `failed:budget`, 群里响铃说一条 "需要主人定夺", 之后这个议题的派活, 转发, 推进都被急停门拒。默认预算不写数字, 等量化报告。
- 全局急停 (`server/src/ctx/dispatch-gate.ts`, 切点 `ctx.dispatch.gate`): 主人设置 `dispatch.paused` 为真时, 派活 (`ctx dispatch`), 开桥接 (`ctx dispatch-bridge`), 群里 @ 转发, 对账自动换人, 取消重开, 推进器都不投递, 各在群里留一条静音的 "已暂停, 未投递: <出口> → <谁>"; 关了恢复。CLI `hxaioa ctx pause` / `resume` (POST `/api/v1/ctx/pause`, 要 dispatch 且只认主人颁发的令牌), 也可直接改设置。两端开关 (#2491): Web 我的 → 外接令牌, 安卓 我 → 外接令牌 最上面一组 "派活" 的 "暂停所有派活" (只有主人看得到), 写的是同一个设置键 (`PATCH /api/v1/settings`, 账号登录进不了 `/ctx/*`); 暂停着时两端总览顶部常驻 "派活已暂停" 提示条, 右侧 "恢复派活"; 文案取协议 `advance.ts` 同一组常量 (安卓 `proto/DispatchPause.kt` 同文), 切点 `ui.settings.dispatch-pause` (开关行) 与 `ui.overview.dispatch-paused` (提示条)。`node tools/check-dispatch-gate.mjs` (并进 `pnpm run check:aop`) 拦没先过 `passGate` 的发送调用。

## Hub 检测与升级 (#2421)

主人原话 (2026-12-30, #2417): "目前你的架构还是扁平的啊. 没有考虑到 [本地/云agent] <-> [另一个, 本地/云agent] 之间的交接(甚至双向多轮)" "来回交接多少次, 我们是需要实际证据的吧? 没有实际数据啊"

- 同一轮, 同一张表: 不另起 cron, 不另起去重表。`ctx.idle.scan` 的 core (`scanCore`) 判完无人干活后调 `hubScan` (`server/src/ctx/idle-run.ts`), 线程与账本快照经切点 `hub.detect` (core `server/src/ctx/hub-detect.ts` `hubDetect`) 判, 命中经 `hub.shadow` 定只记还是放行, 放行的经 `hub.escalate` (core `server/src/ctx/escalate.ts`) 折成 `CtxIdleItem`, 和无人干活卡点一起走 `idle_watch_sent` 去重, `idle_watch_log` 记; 第一级有线程的在线程里送 (见下 "升级链"), 其余经 `ctx.idle.alert` 送。
- 五种检测 (纯函数, 单测 `server/test/hub-detect-2421.test.ts` 各合成一次, `server/test/hub-snap-2421.test.ts` 在真快照形状上各命中一次):
  - `pingpong` 乒乓: 同一线程里同一问题 (`question` 正文去空白标点转小写后的哈希) 被问了不止一次; 或连续几条 `progress` / `answer` 落库时议题账本 (L2 `state` + `delivery[]` + `acceptance[].passes` 压成的 sig) 没变。
  - `wait_cycle` 等待环: 没回的 `request` / `question` 是 发问方 → 被问方 的边, 本地 Agent 上报的 `blocked{dep}` (L4) 同样算边; wait-for 图里每个环报一次。
  - `over_rounds` 超轮: 线程轮数超上限 (上限没定时不判); 机器人接力超过 `CTX_HOP_MAX` 的 @ 照旧不触发, 但 `firesCore` 经 `server/src/ctx/hub-hop.ts` 记一条进 DO KV `hub_hop_over` (只在超限时写), 下一轮对账取走判成 `over_rounds`, 不再静默断链。
  - `reply_late` 超 `reply_by`: 请求或问题过了最晚回复时间, 对方还没回。
  - `lease_expired` 租约过期: 议题负责人 (L2 `owner`) 租约到期没续。
- 阈值: 乒乓次数, 账本不变轮数, 线程轮数, 第二级时限一律取 L0 (#2420) 的分布报告, 写进 `protocol/src/v1/hub-detect.ts` 的 `HUB_LIMITS` 并在 `HUB_LIMITS_REPORT` 写报告路径; 报告前两者为空, 是影子期: 命中只进送达簿 (`CtxIdleRound.shadow`, `hxaioa ctx idle --json` 可见), 不发提醒, 不升级。原来的 "30 分钟没动静" (`IDLE_AFTER_MS`) 作为检测之一保留, 报告出来后一并改取 L0。
- 升级链 (影子期之后): 第一级给总调度 (取法同无人干活: 这个群的调度令牌, 失效的按 `staleOf` 换人或不 @)。命中带线程的 (乒乓, 等待环, 超轮, 超最晚回复, 有线程的租约过期), 第一级在那条协作线程里以系统身份发一条 L3 `escalate` 消息 (#2516, 主人 2027-01-01 定: `server/src/ctx/thread.ts` `hubThreadEscalate`, 原因按种类映射 pingpong / wait_cycle / rounds / timeout / lease, 发给全部总调度 (#2545 多收件人, 同原卡点 @ 全部: 各自进信箱, 谁已读, 谁经 `hxaioa ctx thread claim` 接手记在账本, 两端议题卡 "协作" 分段的升级行显示), 正文即 `hub.escalate` 的结果; 经切点 `thread.deliver` 落成议题里 @ 全部总调度的一条, 线程转 "已升级", 账本记一条非影子 escalate), 不再折成群里的对账消息; 送达簿 `sent[].thread` 标出。线程不在, 已结束或发失败的退回卡点; 没线程的命中 (hop 超限, 租约过期无线程) 照旧经 `ctx.idle.alert` 发卡点。去重键与第二级计时不变; 第一级送出后过了 `escalateAfter` 命中还在, 第二级 "需要你看" (键加 `:need`, 不 @ 调度方), 卡点带 `hub: {level, stances, options}`: 双方各自最后一条 `answer` / `result` 的摘要与 2 到 3 个推荐选项 (按 X 的结论拍板, 拆开, 改派, 交回上级等)。插件在 `hub.escalate` 上可改收件人, 正文, 立场与选项。
- 快照从哪来 (#2421 补, `server/src/ctx/hub-snap.ts` `hubSnap`, 每轮现取, 只读不写库; 出错只记日志, 退回空快照, 不挡这一轮; 插件照旧可在 `hub.detect` 上改):
  - `threads`: L3 线程表 (`ctx_thread` / `ctx_thread_msg`) 最近 `HUB_SNAP_THREADS` (500) 条里没结的 (不是 accepted / rejected / closed), 挂在颁发人令牌能进的群的进行中议题上; 每条读前 `HUB_SNAP_MSGS` (200) 条消息。`question` / `answer` / `progress` / `result` 带正文, `request` 的最晚回复时间取交接包 `reply_by` (L3 的 `question` 没有 reply_by, 超 reply_by 只会出在请求上)。不挂议题的 `ctx ask` 别名线程 (topic 0) 没有群可升级, 不进。
  - `ledgers`: 同一批进行中议题, sig 与切点 `topic.progress.mark` 判真进展同一口径 (`state`, `acceptance[].passes`, `delivery[]`); 只有设了租约 (`owner.lease > 0`) 的负责人才带 `owner`, 租约 0 是没设, 不判过期。
  - `sigs`: 线程消息落库时的账本 sig 不另存, 由议题 `lastProgressAt` 推: 上次真进展之后落库的消息都对着现在这份账本, 之前的不给 sig (乒乓的 "账本没变" 宁可漏不误报); 没有 `lastProgressAt` 的议题自 L2 起账本没真变过, 全部同一份。
  - `blocked`: L4 令牌行 `local.blocked` (DO 回收后仍在) 里 `reason=dep` 且 `detail` 写了等谁、没到 `until` 的; `detail` 按 `ctx:<id>`, 令牌 id, 或同一颁发人还在的令牌名 (可带 @) 认成一方, 认不出的原样留着 (不会和线程的边连上)。L4 上报没有议题号, 这条边不带 topic。
  - 一方统一写 `ctx:<令牌 id>`: 线程存的是裸令牌 id, 议题负责人与升级路由用 `ctx:` 前缀, 不统一的话等待环连不上; 网关 Agent (`gw:`) 与账号原样。
  - `hops`: 照旧由 `hub-hop.ts` `hopTake` 取。
- 影子期照旧: `HUB_LIMITS` 空, `HUB_LIMITS_REPORT` 为 null, `hub.shadow` 全部只记。接上真快照后, 不要阈值的四种 (乒乓按 "又问了一遍" / "连着两条进展或回答账本没变", 等待环, 超 reply_by, 租约过期) 与 hop 超限在线上会真命中并进送达簿 `shadow`; 线程轮数的超轮 (`rounds` 没定) 仍不判。

### HUB_LIMITS 各键与 L0 量化输出的对应 (只记录, 阈值待主人按 L0 报告定)

L0 读接口 `GET /api/v1/dispatch/handoff-quant` 返回 `HandoffQuant` (协议 `protocol/src/v1/handoff-quant.ts`, 文档 `docs/features/handoff-quant.md`)。L5 的阈值键与它不是一一同口径, 定数时按下表取, 差别写在右列; L5 自己在影子期把每次命中量到的数记在送达簿 `shadow[].measure`, 可与 L0 并排看。

| `HUB_LIMITS` 键 | L5 量的是什么 (`measure`) | L0 最接近的输出 | 差别 |
|---|---|---|---|
| `pingpong` | 同一线程里同一问题指纹出现几次 | `pingpong` 分布 (`handoffPingpong`) 与 `shadow` 里 rule `pingpong` | 单位不同: L0 数一件事一天里相邻两手正好反向 (A→B, B→A) 的最长串手数, L5 数同一问题重复几次; L0 没有问题级的量, 不能直接拿 L0 的分位当 L5 的次数 |
| `still` | 连续几条 `progress` / `answer` 落库时议题账本没变 (`measure` = 条数) | 无同口径; 时间维度最接近的是 `quiet` (回合内最长静默) 与 `gaps` (落定到下一手), `shadow` rule `idle` | L0 量的是毫秒, L5 量的是条数; 账本变没变 L0 不看 |
| `rounds` | L3 线程轮数 `Thread.round` (发起方在接收方之后再开口算新一轮) | `hops` 分布与 `shadow` rule `depth` (一件事一天里最大的第几手), `cuts` 断链次数 | L0 的 hop 是 @ 接力深度 (`hopOf + 1`), 不是一条线程里的来回轮数; L3 另有 `Thread.hop` (委托链深度, 子线程 +1), 三个数互不相同。hop 超限本身不读 `HUB_LIMITS`, 上限是 `CTX_HOP_MAX` (4) |
| `escalateAfter` | 第一级送出到命中仍在的时长 (毫秒) | 无同口径; `gaps` / `quiet` 只是 "多久没人接着干" 的旁证 | L0 不记升级; 第二级时限要等影子期结束、第一级真发过之后才有自己的分布 |
| (无) | — | `switches` 转手次数, `fake` 假完成代理 | L5 没有对应检测, 不用 |

### L0 `handoff.detect` 与 L5 两套 "乒乓 / 超深" 口径差异 (只记录, 不合并)

| | L0 `handoff.detect` (`server/src/ctx/handoff-quant.ts` `handoffShadowCore`) | L5 `hub.detect` (`server/src/ctx/hub-detect.ts`) |
|---|---|---|
| 数据 | 交接观测行 `HandoffObs`: 每条结构化 @ 被一把令牌听到并送出 (`trigger-fire.ts` `heard`) 记一行 | L3 线程与消息, L2 账本, L4 blocked{dep}, hop 超限记录 |
| 粒度与时机 | 一件事 (`t:<议题>` 或 `m:<群>:<seq>`) 一个 UTC 日; 每日 cron 归档过完 3 天的那天时跑 | 一条线程 (乒乓, 超轮, 超 reply_by), 一个议题 (租约, hop); 每半小时对账同一轮 |
| 乒乓 | rule `pingpong`: 相邻两手反向连成的最长串 (手数, 不到一个来回为 0), 只报值不判 | `pingpong`: 同一问题被问了不止一次, 或连续几条进展 / 回答账本没变; 影子期 "命中" 即记 |
| 超深 | rule `depth`: 当天这件事各行 `hop` 的最大值; 超过 `CTX_HOP_MAX` 没触发的另记 `cut` 行 (接活方为空, `hop` = `hopOf + 1`), 每把听到的令牌各一行 | `over_rounds` (键 `over_rounds:hop:<议题或群#seq>`): `firesCore` 超限时 `hopNote` 记一条, 同一条消息只记第一个被 @ 的, `measure` = `hopOf` (比 L0 同一事件的 `hop` 小 1); 另有线程轮数超 `rounds` (没定不判) |
| 交叉 | 线程每步经 `thread.deliver` 落成议题里 @ 对方的群消息, 走同一条触发路径, 所以也会记成 L0 观测行 (按代码路径推断; 单测里能看到观测写入): 正常的 问 / 答 来回在 L0 会数成乒乓串, L5 只有同一问题重复才算 | L3 自己的 `ctx.hop.overflow` 还会在线程升级账本 `ctx_thread_esc` 记一条 `why: hop` (shadow), 与 L5 的 hop 记录并存, 上限同源 `hopLimit` |

两套都在影子期, 各记各的; 合不合并、阈值取哪一套的分布, 待主人看了 14 天报告再定。

旧提醒怎么映射到新卡点:

| 旧提醒 | 新卡点种类 | 变化 |
|---|---|---|
| 议题 30 分钟没人干活 | `idle` | 不变, 阈值待 L0 |
| 桥接待报到超时 | `pending` | 不变 |
| 看板进行中负责人空闲 | `board` | 不变 |
| 关联全关可结单 | `close` | 不变 |
| 等主人评审 / 本人动作 | `wait` | 不变 (L2 合入后改读 `state`) |
| 机器人接力超过 4 层静默断链 | `over_rounds` (键 `over_rounds:hop:<议题或群#seq>`) | 新: 不再无痕 |
| (无) Agent 之间来回问同一件事 | `pingpong` | 新 |
| (无) A 等 B, B 等 A | `wait_cycle` | 新 |
| (无) 过了最晚回复时间 | `reply_late` | 新 |
| (无) 负责人租约过期 | `lease_expired` | 新 |

## 同类提醒入口 (#1918 扫过)

| 入口 | 发送者 (source) | 发到哪 | @ 谁 | 去重 | 事后怎么查 |
|---|---|---|---|---|---|
| 无人干活对账 | 调度提醒 `system:idle`, quiet | 卡点所在群的群流 (不进议题) | 调度方令牌; 只有等主人的那群不 @ 人 (#27783) | `idle_watch_sent` 没变不送, 6 小时保底 | 送达簿 `hxaioa ctx idle` (seq + 收件人) |
| 额度预警 / 同组切换 | 额度提醒 `system:quota`, 系统行 | 令牌所在群 (议题范围的在议题里) | 无, 只写一行 | 每把令牌越线状态, 去重键 `q:<令牌>:` | 群里搜 "额度"; 行带令牌名 |
| 没开工 / 没报到自动换人 | 系统行 (auto-swap) | 原派活所在群 / 议题 | 无, 写 "X 没开工; 已自动换给 Y"; 等主人的议题不换 (#27783) | 每件活最多换 2 次 | `hxaioa ctx bridges` 原因列 + 议题里的系统行 |
| 云 Agent 回复 / 超时 | 云 Agent `system:cloud-agent` | 主人的插件通知群 (不进工作群) | 主人 | 一个会话一张卡 (#1835) | 插件通知群 |

#28936 再扫 (服务端, Web, 安卓): 会 @ 调度方的只有无人干活对账 (议题卡点, 看板假进行中, 可结单), 都走 `idleJudge` 的同一套认身份; 会把等主人当停滞的只有对账与自动换人, 都走同一个切点 `topic.wait.of` (#2423 起读议题 `state`, 原来是 "现在" 文本正则 `idleWaitOf`)。全局进展 (#2216) 的 "等我" 与分道也改读 `state`, 六格进度读 `delivery`, 三处同一口径。Web 与安卓没有自己判停滞或选 @ 谁的代码 (两端 grep "停滞" "没人在干活" 为零), 只渲染服务端发的消息。

#27783 再扫: 只有无人干活对账 (议题卡点, 看板假进行中, 可结单) 与自动换人会把等主人的议题当停滞; 额度提醒与云 Agent 回复/超时不按议题判, 不受影响。

两端一致: 以上都是群里的普通消息或系统行, Web 与安卓按同一份事件渲染 (发送者按 source 画图形, #865), 端上不推导; 送达簿只经 CLI / 接口读, 不进两端界面。议题范围的令牌只读得到自己的议题, 看不到群流里的调度提醒, 要查用送达簿。

## 选人时的可信额度

- 网关整份 `GET /quota` 一次算全部账号, 账号多时慢过 Worker 30 秒取数上限, 人员池整片 "额度还在取"。
- 任何一次读到的账号额度 (整份, 单账号, 网页批量, 网页整份报告, 派前预检) 都记进额度读数簿 (`server/src/cloud-agent/quota-known.ts`, 6 小时可信; #1808 起落 Hub SQLite 每本一行, 最多 1 分钟写一次 (三刀从 10 分钟改, 部署与回收不再丢掉十分钟内没落库的读数), 回收后读回), 行的额度从它回填。
- #1808: 整份 `/quota` 失败一次熔断 30 分钟; 带额度的人员池调用顺带补读最多 24 个没读数或读数超 3 小时的空闲候选 (经 Worker 代取, 下一次交回时读进读数簿), 读失败的 2 小时内不再补。二刀: 排过的 10 分钟内不再排 (超时也算), 队首超时的不再堵住后面的人; Worker 单账号只等 8 秒, 没回的后台取满 30 秒一批送回; pick 单查也按上次排的从早到晚轮转。三刀: Worker 交回的补读结果进作用域时留快照, 每条在只含它的作用域里重放; 之前人员池里回收移组 (额度用完的移出待命池) 发一次写请求就清空代取作用域, 在时限内回来的补读整批丢掉, 又因 "排过 10 分钟不再排" 白白锁住; 超时, 连不上, 网关 408/429/502/504 也记原因 (10 分钟退避), 网关明说的错仍 2 小时; 网页单个/成批, 派前预检, pick 单查的失败一样记; 带额度的 `ctx pool --json` 多 `quotaFill` (每网关读数几条, 退避/刚排过几个, 最近一批 ok/hard/soft/late 计数, 最慢一个用时, 失败原因)。
- `GET /ctx/agents?pick=1` (dispatch auto) 回填后仍无人可派, 单查前 3 个额度未知的空闲候选 (已接入在前) 的单账号额度, 共等 6 秒 (`server/src/ctx/quota-fill.ts`); 选中后派前预检 (#1266) 照旧再查一次。
