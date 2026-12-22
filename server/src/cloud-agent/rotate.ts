import { CLOUD_AGENT_CODE, CLOUD_AGENT_ROTATE_BUDGET_MS, CLOUD_AGENT_ROTATE_MAX, CLOUD_AGENT_SETTLE_GRACE_MS, cloudAgentRotateWait, cloudAgentRotatedNote, cloudAgentSettleWait } from "@hx-aioa/protocol";
import type { GrantPoints } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { rotateProxy } from "./account-ops";
import type { CloudAgentService } from "./service";

type Point = GrantPoints["cloud-agent.forbidden.retry"];
export type ForbiddenRetry = (x: Point["in"]) => Promise<Point["out"]>;
// 等待可换 (单测用假时钟); switching 是换完 IP 正等新出口时的通知 (#1053, 推 op_state switching)
export type RotateClock = { now: () => number; sleep: (ms: number) => Promise<void> };
export type RotateSwitch = (x: { gateway: string; accountId: string; rotations: number; retryAt: number }) => void;
export const realClock: RotateClock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
// 换满或超预算的失败带上换过几次, op_state 据此写 reason ip
export type RotatedFail = ApiFail & { rotated?: number };
const SERVER_ERROR = 500;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 上游回的 403 (网关原样带回, code 是云 Agent 的): 多半是账号出口 IP 被拦。 */
const blocked = (e: unknown): e is ApiFail => e instanceof ApiFail && e.status === 403 && e.code === CLOUD_AGENT_CODE;
/** 新 IP 还没通的样子: 连不上, 上游 5xx (service 都记成 502)。超时不算: 网关可能已收下, 发送接口没有去重键, 重发会让 Agent 收到两遍。 */
const unsettled = (e: unknown): boolean => e instanceof ApiFail && e.status >= SERVER_ERROR && !(e as { timedOut?: boolean }).timedOut;
const failWith = (e: ApiFail, rotated: number, rotateError?: string): RotatedFail => Object.assign(new ApiFail(e.status, e.code, e.message + cloudAgentRotatedNote(rotated, rotateError)), { rotated });

/** 切点 cloud-agent.forbidden.retry 的 core: (#861) 没到上限就换这个账号的代理并重试, 换失败或到上限就停; 换完先等 waitMs 让新出口稳定 (#1053)。 */
export const rotateCore =
  (svc: CloudAgentService): ForbiddenRetry =>
  async (x) => {
    if (x.attempt > CLOUD_AGENT_ROTATE_MAX) return { retry: false };
    try {
      await rotateProxy(svc, x.gateway, x.accountId);
      return { retry: true, waitMs: cloudAgentRotateWait(x.attempt) };
    } catch (e) {
      return { retry: false, error: errText(e) };
    }
  };

/**
 * 按账号的发送 / 会话请求被上游 403 时, 经切点决定换 IP 再发同一请求 (#861); 只对 403 换, 换 IP 本身不走这里。
 * 换完先等 waitMs 再重发; 换完 CLOUD_AGENT_SETTLE_GRACE_MS 内连不上 / 超时 / 5xx 算新 IP 还没稳, 同一 IP 退避重试, 不再换也不计次 (#1053);
 * 总耗时超 CLOUD_AGENT_ROTATE_BUDGET_MS 判失败。account 给不出 (Agent 找不到账号) 时照原样抛; 最后抛的是上游原话加 "已自动换 IP N 次"。
 */
export async function withRotate<T>(svc: CloudAgentService, gateway: string, account: string | (() => Promise<string | undefined>), run: () => Promise<T>): Promise<T> {
  const clock = svc.clock ?? realClock;
  const start = clock.now();
  let rotated = 0;
  let settledAt = 0;
  let tries = 0;
  let last: ApiFail | undefined;
  let accountId = typeof account === "string" ? account : undefined;
  for (;;) {
    try {
      return await run();
    } catch (e) {
      if (last && unsettled(e)) {
        // 过了宽限或预算新 IP 仍不通, 也算 IP 的问题
        const wait = cloudAgentSettleWait(++tries);
        if (clock.now() - settledAt >= CLOUD_AGENT_SETTLE_GRACE_MS || clock.now() + wait - start > CLOUD_AGENT_ROTATE_BUDGET_MS) throw failWith(last, rotated);
        await clock.sleep(wait);
        continue;
      }
      if (!blocked(e)) throw e;
      accountId ??= typeof account === "function" ? await account().catch(() => undefined) : undefined;
      if (!accountId) throw e;
      if (rotated && clock.now() - start >= CLOUD_AGENT_ROTATE_BUDGET_MS) throw failWith(e, rotated);
      const r = await (svc.retry ?? rotateCore(svc))({ uid: svc.uid, gateway, accountId, attempt: rotated + 1, error: e.message });
      if (!r.retry) throw rotated || r.error ? failWith(e, rotated, r.error) : e;
      rotated++;
      last = e;
      tries = 0;
      const wait = Math.max(0, Math.min(r.waitMs ?? 0, CLOUD_AGENT_ROTATE_BUDGET_MS - (clock.now() - start)));
      svc.switching?.({ gateway, accountId, rotations: rotated, retryAt: clock.now() + wait });
      if (wait) await clock.sleep(wait);
      settledAt = clock.now();
    }
  }
}
