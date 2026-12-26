# 无人干活对账与额度回填 (#1783)

主人原话 (2026-12-26 MuseFlash 总群 #24887): "现在怎么又没有任何 Agent 在工作了? 你能不能搞个提醒或者什么的, 反正你自己想办法。" "为什么现在开了那么多议题, 他完成了你又不结, 还是说根本就没完成"

## 无人干活提醒调度方

- 时机: 搭半小时 cron (`server/src/cron.ts` `halfHourly`), 不新增定时器。
- 扫什么 (切点 `ctx.idle.scan`, core `server/src/ctx/idle-run.ts` `scanCore`, 判定 `server/src/ctx/idle-watch.ts` `idleJudge`): 主人有桥接或调度令牌 (有 `dispatch` 权限的外接令牌) 的群里的进行中议题。
  - 议题里没人在干活且 30 分钟 (`IDLE_AFTER_MS`) 没动静: 卡点, 原因按已有记录写 (叫不醒, 出错原因, 空闲, 派活失败四类 策略拒接 / 工作区没开 / 没额度 / 超时没回应, 都没有就写 "议题里没有接入的 Agent")。
  - 桥接待报到超过 30 分钟: 人员池里它算 "在干活", 这里单列成卡点。
  - 看板 (#1062) 进行中, 负责人是桥接 Agent 且已空闲 30 分钟。
  - 议题关联链接里的 GitHub issue / PR 全部已关闭或合入: 提示可结单 (主人的 GitHub 授权, 每批 40 个一次 GraphQL), 不自动结。
  - 整站没有一个 Agent 在干活时, 提醒首行写明。
- 送给谁 (切点 `ctx.idle.alert`, core `alertCore`): 每群一条, 以 "调度提醒" 身份发静音消息 (路由 quiet, 不推送), 只 @ 调度方: 议题是 Agent 开的 @ 它, 看板行 @ 派活方, 主人开的议题改 @ 本群的调度令牌; 一个调度方都没有就不发, 从不 @ 主人。
- 去重: 同一卡点同一原因 3 小时 (`IDLE_REPEAT_MS`) 内不重复, 记录是一条 DO KV `idle_watch_sent`, 只在发了提醒时写。

## 选人时的可信额度

- 网关整份 `GET /quota` 一次算全部账号, 账号多时慢过 Worker 30 秒取数上限, 人员池整片 "额度还在取"。
- 任何一次读到的账号额度 (整份, 单账号, 网页批量, 派前预检) 都记成该账号最近可信读数 (`server/src/cloud-agent/quota-known.ts`, 内存 6 小时, 换实例丢), 整份取不到时回填。
- `GET /ctx/agents?pick=1` (dispatch auto) 回填后仍无人可派, 单查前 3 个空闲候选 (已接入在前) 的单账号额度, 共等 6 秒 (`server/src/ctx/quota-fill.ts`); 选中后派前预检 (#1266) 照旧再查一次。
