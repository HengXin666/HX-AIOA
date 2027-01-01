# 交接量化底座 (#2420)

总览 #2417 后面的子项 (乒乓, 超轮, 停滞熔断, hop 断链改升级) 都要阈值。阈值不拍脑袋: 先记每次派活与交接的形状, 攒 14 天出分布报告, 再把常量写进协议。本功能只量不拦。

## 记什么

每次派活或交接记一行观测 `HandoffObs` (协议 `protocol/src/v1/handoff-quant.ts`), 一行一个 (群, 触发 seq, 接活方), 跟转发行一样 7 天删。先存主人 VPS 的 pstore (`store.vps.call` 命名空间 `aioa.handoff_obs`, 0 行 CF 写), VPS 不在或存不进时退化写 Hub 表 `handoff_obs` (Hub init 建表, VPS 在时它一直是空的), 读时两边合起来; 本实例内存留最近的行, 同一回合的落定与追问多半不用再查 (`server/src/ctx/handoff-store.ts`):

- `at` 派出时刻, `room` 群, `seq` 触发消息, `from` 派活方 (人是 `user:<账号>`, 机器人是来源 id, 外接令牌为 `ctx:<令牌>`), `to` 接活方 `ctx:<令牌>`
- `topic` 这件事的键: 议题里的是 `t:<议题 id>`; 不在议题里, 引用了某一回合 (触发消息, 回合卡, 回执) 的接着它的键; 机器人接力的接着上一手交给它的那件事; 都没有时 `m:<群>:<seq>`
- `hop` 第几手: 触发消息的 `hopOf` + 1, 人派的是 1, 人派给 A, A 再 @ B 是第 2 手
- `cut`: 结构化 @ 了它但 `hopOf > CTX_HOP_MAX`, 照旧不触发, 记一行接活方为空
- 落定 (`turnSettled`) 补 `settledAt`, `end` (done / failed / timeout, 同 `dispatchOutcome` 口径) 与 `quietMs` (回合开着时两次进展之间最长的一段, 只在本实例内存里数, 换了实例的回合不报)
- 落定为完成后 24 小时内主人在同一议题说话, 或引用这一回合 (触发消息, 回合卡, 回执) 发消息, 记 `chased`

调用位置: 派活与触发 `server/src/ctx/trigger-fire.ts` `heard`, 回合进展 `grant-points.ts` `replyMention`, 落定 `receipt.ts` `turnSettled`, 主人追问 `wire.ts` 落库后。都经切点 `handoff.observe`, 出错只记日志, 不影响派活。

## 五个量

每天每件事一组原始样本 `HandoffTopicDay` (不是小时计数, 才能算分位):

| 量 | 算法 (协议纯函数) |
| --- | --- |
| 转手次数 | `handoffSwitches`: 这件事这天按时间排, 接活方换了几次 |
| 链路深度 | 每行的 `hop`, 外加断链次数 `cuts` |
| 同一对来回 | `handoffPingpong`: 相邻两手正好反向 (A 给 B, B 给 A) 连成的最长串, 不到一个来回为 0 |
| 假完成代理 | 落定为完成的回合里, 24 小时内同一件事又派了 (`handoffRedo`) 或被主人追问的比例 |
| 空转时长 | `quiet`: 回合内最长静默; `gaps`: 落定到同一件事下一手的间隔 |

## 归档与留存

- 每天的 cron (与调度每日汇总同一次, 不新开定时) 把过完 3 天 (24 小时补记已定) 还没归档的那天按件汇成 `HandoffDayBody`, 每件先过检测器 `handoff.detect` (影子模式, 只记命中值)。
- 先存主人 VPS 的 pstore (`store.vps.call` 命名空间 `aioa.handoff_day`, 键 `d␟<UTC 日>`, 删 30 天前的); VPS 不在或存不进时写 Hub 的 `quant_day` (kind `handoff`)。`quant_day` 的留存按类: `dispatch` / `receipt` 仍 8 天, `handoff` 30 天。
- 起记前的天 (最早一行观测之前) 不记成 0, 读时算缺。
- 缺的天带原因 `why` (#2608): `before` 整天在起记时刻 `HANDOFF_SINCE` (#2429 部署完成, 2026-12-31 23:34 UTC+8) 之前; `none` 记着但这天没有派活与交接 (群里没有 @ 外接令牌的消息); `unread` 该读的 VPS 存储取不到, 只查了 Hub 表 (没配 VPS 的部署等同这天没有交接)。原因只看这次读已经读过的 (VPS 列表是否失败, 日期), 不多读一行。

## 读接口

- `GET /api/v1/dispatch/handoff-quant?days=14` (只给主人, `days` 1 到 30) 与外接令牌 `GET /api/v1/ctx/dispatch/handoff-quant` (要 `read`, 只含读得到的群), 都过切点 `handoff.quant.read` (`core:handoff-days`)。
- 返回 `HandoffQuant`: 有数的天 `days`, 缺的天 `missing` 与各自原因 `why`, 件数, 每个量的 `n / p50 / p90 / p95 / max` (最近秩), 断链次数, 假完成分子分母, 以及每条检测规则 `shadow`: 它的分布与 "阈值取 P50 / P90 / P95 时会拦多少件"。
- 归档了的天取归档, 还没归档的从观测行现算, 所以当天派的活当天就看得到。

## 十四天报告 (#2540)

- 协议 `handoffSuggest`: 有数的天满 `HANDOFF_QUANT_DAYS` (14) 才 `ready`, 每条影子规则取分布的 P90 (`HANDOFF_SUGGEST_PCT`) 作建议值, 带 "按它拦会拦多少件" 与样本数, 样本少于 `HANDOFF_SUGGEST_MIN_N` (30) 标 "样本不足"; 不满 14 天给 `readyOn` (按现在进度哪天满) 与预览。规则对应将来的常量: 转手 `HANDOFF_SWITCH_MAX`, 乒乓 `PINGPONG_ROUNDS_MAX`, 深度 `HOP_ESCALATE_AT`, 空转 `IDLE_STALL_MS`。`handoffReportMd` 出报告正文 (无样本原因, 分布, 影子命中, 建议); 有缺的天时分布表前有 `## 无样本原因`, 按原因分组并成段, 一天都没有时开头写明本期没有样本。读接口回的不是交接量化 JSON 时脚本写 error, 不出全 0 报告。
- Web: 云 Agent 页 调度统计 弹窗页脚 "交接报告" (`client/web/src/ui/cloudagent/HandoffReport.tsx`), 打开与点刷新各读一次主人读接口, 看分布与建议, 可下载 Markdown / JSON; 没有样本时空态下按原因列出缺的天。截图入口 `?mock=quant&view=handoff`。安卓暂未做。
- 每天: 工作流 `.github/workflows/handoff-report.yml` (UTC 01:40, 也可手动给天数) 跑 `server/scripts/handoff-report.ts`, 用仓库变量 `AIOA_CTX_SERVER` 与 secret `AIOA_CTX_TOKEN` (外接令牌只给 read) 读外接令牌接口, 产物 `handoff-report` (md + json, 留 30 天), 同时放老议题 state 回填预演 (`tools/topic-state-backfill.mjs --json`, 只读; 读议题接口一律带 `format=json`, 回文本时报错不当空, #2608); 没配令牌时产物写明缺什么。
- 建议只是建议: 常量由主人看报告拍板后另开 PR 写进协议, 注释引用报告与所取分位; 之前检测器仍只记不拦。

## 不做

- 不拦截, 不改派活, 回执, 群消息; 阈值常量等 14 天报告 (`docs/research/entries/`) 出来后另开 PR 写进协议。
- 安卓端暂不画报告入口 (Web 与每日产物先行)。
- 本地 Agent (listen) 的回合在系统里还没有落定事件, 它们的行没有 `end`, 不进假完成分母; 等人员池子项 (#2419) 给出落定再补。

## 切点

- `handoff.observe`: 入参 `{ obs: HandoffObs }`, 结果 `{ obs: HandoffObs | null }`; `core:handoff-log` 写一行, 插件可改列或给 null 丢掉。
- `handoff.detect`: 入参 `{ day, topic: HandoffTopicDay, rows: HandoffObs[] }`, 结果 `{ hits: { rule, value }[] }`; `core:shadow` 报四条规则的值。
- `handoff.quant.read`: 入参 `{ uid, days, now }`, 结果 `{ since, now, days: HandoffDay[], missing, why? }`; `core:handoff-days`。

## 花多少 (CF)

VPS 在时: 每条派活或交接 0 行 CF 写, 0 行读 (空表的主键点查), 只多一次 VPS 写 (DO 里等一次 hxoad 往返); 落定与主人追问各多一次 VPS 写, 内存没有时多一次 VPS 列。VPS 不在时退化: `handoff_obs` 插一行 (加议题索引 2 行写), 落定 1 行写。每天 cron 列 VPS 3 天的观测行, 汇总 1 条交 VPS (VPS 不在时 1 行写 `quant_day`)。评审见 PR 的 `## CF 额度评审`。
