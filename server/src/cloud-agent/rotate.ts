import { CLOUD_AGENT_CODE, CLOUD_AGENT_ROTATE_MAX, cloudAgentRotatedNote } from "@hx-aioa/protocol";
import type { GrantPoints } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { rotateProxy } from "./account-ops";
import type { CloudAgentService } from "./service";

type Point = GrantPoints["cloud-agent.forbidden.retry"];
export type ForbiddenRetry = (x: Point["in"]) => Promise<Point["out"]>;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 上游回的 403 (网关原样带回, code 是云 Agent 的): 多半是账号出口 IP 被拦。 */
const blocked = (e: unknown): e is ApiFail => e instanceof ApiFail && e.status === 403 && e.code === CLOUD_AGENT_CODE;

/** 切点 cloud-agent.forbidden.retry 的 core: (#861) 没到上限就换这个账号的代理并重试, 换失败或到上限就停。 */
export const rotateCore =
  (svc: CloudAgentService): ForbiddenRetry =>
  async (x) => {
    if (x.attempt > CLOUD_AGENT_ROTATE_MAX) return { retry: false };
    try {
      await rotateProxy(svc, x.gateway, x.accountId);
      return { retry: true };
    } catch (e) {
      return { retry: false, error: errText(e) };
    }
  };

/**
 * 按账号的发送 / 会话请求被上游 403 时, 经切点决定换 IP 再发同一请求 (#861); 只对 403 生效, 换 IP 本身不走这里。
 * account 给不出 (Agent 找不到账号) 时照原样抛; 最后抛的是上游原话加 "已自动换 IP N 次"。
 */
export async function withRotate<T>(svc: CloudAgentService, gateway: string, account: string | (() => Promise<string | undefined>), run: () => Promise<T>): Promise<T> {
  let rotated = 0;
  let accountId = typeof account === "string" ? account : undefined;
  for (;;) {
    try {
      return await run();
    } catch (e) {
      if (!blocked(e)) throw e;
      accountId ??= typeof account === "function" ? await account().catch(() => undefined) : undefined;
      if (!accountId) throw e;
      const r = await (svc.retry ?? rotateCore(svc))({ uid: svc.uid, gateway, accountId, attempt: rotated + 1, error: e.message });
      if (!r.retry) throw rotated || r.error ? new ApiFail(e.status, e.code, e.message + cloudAgentRotatedNote(rotated, r.error)) : e;
      rotated++;
    }
  }
}
