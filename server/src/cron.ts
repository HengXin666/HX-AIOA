import { CAP_CF_QUOTA, type CfUsageItem } from "@hx-aioa/protocol";
import { cfUsage } from "./api-cf";
import { capOn } from "./deploy-caps";
import { budgetCheck, recordDay } from "./cf-budget";
import { archiveMeter } from "./cf-meter-archive";
import { flushActive } from "./api-presence";
import type { Core } from "./core";
import { systemNotice } from "./system-notice";
import { trustSweep } from "./plugins/trust";
import { sweepShares } from "./plugins/share-svc";
import { idleWatch } from "./ctx/idle-run";
import { dispatchDaysFill } from "./ctx/dispatch-stats";
import { handoffDaysFill } from "./ctx/handoff-day";

export { majorRemind } from "./agent-want";

const CF_SOURCE = "CF 额度";
const KEY_CF_ALERT = "cf_alert_day";
const CF_ALERT_RATIO = 0.8;
const PCT = 100;

/** 80% 提醒的正文: 每项带占比与用得最多的那个 Worker / 库 (#762), 一眼看出是谁。 */
export function cfAlertText(hot: Pick<CfUsageItem, "label" | "used" | "limit" | "by">[]): string {
  const one = (i: (typeof hot)[number]) => `${i.label} ${Math.round((i.used / i.limit) * PCT)}%${i.by?.[0] ? ` (最多: ${i.by[0].name} ${i.by[0].used})` : ""}`;
  return `今天 (UTC) 的 CF 免费额度已用超过 80%: ${hot.map(one).join(", ")}`;
}

/** 任一 CF 额度用到 80% 时提醒一次, 每天最多一条。 */
async function cfCheck(core: Core, storage: DurableObjectStorage): Promise<void> {
  const u = await cfUsage(core.env);
  if (u.day) await budgetCheck(core, storage, Object.fromEntries((u.items ?? []).map((i) => [i.key, i.used])), u.day);
  const hot = (u.items ?? []).filter((i) => i.used >= i.limit * CF_ALERT_RATIO);
  if (!hot.length || !u.day || (await storage.get<string>(KEY_CF_ALERT)) === u.day) return;
  await storage.put(KEY_CF_ALERT, u.day);
  await systemNotice(core, "need_me", { id: "system:cf", name: CF_SOURCE, icon: "cloud" }, cfAlertText(hot));
}

/** 每天的 cron: 记下前一天的 CF 用量 (#169), 调度每日汇总 (#1736) 与交接每日汇总 (#2420), 再跑各服务端插件的 daily (如提交热力图累计 #134)。 */
export async function heatmapDaily(core: Core, storage?: DurableObjectStorage): Promise<void> {
  if (storage) await recordDay(core, storage).catch((e) => console.error("CF 用量记录失败:", e));
  try {
    dispatchDaysFill(core);
  } catch (e) {
    console.error("调度每日汇总失败:", e);
  }
  // 交接每日汇总 (#2420): 同一次 cron, 先交 VPS, 交不进写 quant_day
  await handoffDaysFill(core).catch((e: unknown) => console.error("交接每日汇总失败:", e));
  await core.l2a.daily();
}

/**
 * cron 每 30 分钟一次 RPC 做完: Agent 活跃与旧入口调用计量落库, CF 额度检查, 无人干活对账 (#1783), 计量小时桶归档到 VPS (#1504, 切点 cf.meter.archive), 始终信任插件的自动放行, 各服务端插件的 halfHourly (按启用跳过)。
 * 不多一次 DO 请求; 返回各插件的结果, 只用于日志。
 */
export async function halfHourly(core: Core, storage: DurableObjectStorage): Promise<Record<string, unknown>> {
  flushActive(core);
  try {
    core.chats.legacy.flush();
  } catch (e) {
    console.error("旧入口调用计量落库失败:", e);
  }
  // 已不在的令牌的关联行 (#23111): 每天清理划了到期线, 这里每轮接着删一批, 摊开不压在 cron 那一小时
  try {
    core.ctx.store.sweepGone();
  } catch (e) {
    console.error("已不在令牌清理失败:", e);
  }
  try {
    core.agentGui.sweep();
  } catch (e) {
    console.error("Agent GUI 审批清理失败:", e);
  }
  const cf = (await capOn(core, CAP_CF_QUOTA)) ? cfCheck(core, storage).catch((e) => console.error("CF 额度检查失败:", e)) : null;
  // 始终信任的插件有新版就自动放行 (#202); 没有信任项时不拉市场
  const trust = trustSweep(core).catch((e) => console.error("自动放行失败:", e));
  // 过期的共享邀请 (#204); 没用过共享的部署不建表
  try {
    sweepShares(core);
  } catch (e) {
    console.error("共享邀请过期清理失败:", e);
  }
  // 收完的计量小时桶交 VPS (#1504): 搭这一次 RPC, 0 行读写; 没有 VPS 时跳过, 不抛
  const arc = archiveMeter(core);
  // 无人干活对账 (#1783): 卡点静音 @ 调度方, 不推送主人
  const idle = idleWatch(core, storage).catch((e) => console.error("无人干活对账失败:", e));
  const [, r] = await Promise.all([cf, core.l2a.halfHourly(), trust, arc, idle]);
  return r;
}
