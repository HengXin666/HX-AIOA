// 补读概况 (#1808 第三刀, 带额度的人员池调用才有): known 读数簿里的读数, failing 退避中 (softFailing 其中超时/连不上/上游慢的短退避), tried 10 分钟内刚排过的, oldestMin 最旧读数几分钟前;
// total 本 Hub 唤醒以来各种结果累计, last 最近一批 (ok 读到, hard 网关明说的错或没读数, soft 超时/连不上/上游慢, late Worker 列表没等到、后台送回; msMax 最慢一个的用时, reasons 失败原因计数)
export type CtxQuotaFillTally = { ok: number; hard: number; soft: number; late: number };
export type CtxQuotaFill = { gateway: string; known: number; failing: number; softFailing: number; tried: number; oldestMin?: number; total: CtxQuotaFillTally; last?: { at: number; tally: CtxQuotaFillTally; msMax: number; reasons: Record<string, number> } };
