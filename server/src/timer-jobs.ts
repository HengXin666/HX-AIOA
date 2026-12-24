import { TIMER_AGG_PREFIX, TIMER_CARD_PREFIX, TIMER_FALLBACK, TIMER_PROMPT_PREFIX } from "./constants";
import type { Core } from "./core";
import { TIMER_MIGRATE } from "./files/migrate";
import { TIMER_E2E_PREFIX, expireE2eRoom } from "./ctx/e2e-room";

/** DO 共用闹钟到点后按名字分派: 兜底推送, 聚合窗口, 确认超时, 测试群到期, 冷迁移; 其余交给认领它的服务端插件 (如待办提醒)。 */
export async function runTimer(core: Core, name: string): Promise<void> {
  if (name === TIMER_FALLBACK) await core.pipeline.runFallback();
  else if (name.startsWith(TIMER_AGG_PREFIX)) await core.pipeline.flushBucket(name.slice(TIMER_AGG_PREFIX.length));
  else if (name.startsWith(TIMER_CARD_PREFIX)) await core.pipeline.flushHeld(name.slice(TIMER_CARD_PREFIX.length));
  else if (name.startsWith(TIMER_PROMPT_PREFIX)) await core.agents.expire(name.slice(TIMER_PROMPT_PREFIX.length));
  else if (name.startsWith(TIMER_E2E_PREFIX)) await expireE2eRoom(core, name.slice(TIMER_E2E_PREFIX.length));
  else if (name === TIMER_MIGRATE) await core.migrator.tick();
  else if (!(await core.l2a.timer(name))) console.error(`没有人认领闹钟 ${name}`);
}
