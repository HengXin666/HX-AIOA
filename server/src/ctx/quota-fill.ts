import { dispatchPickCore, type CloudQuotaAccount, type CtxGatewayAgent } from "@hx-aioa/protocol";
import { markRows } from "./quota-out";

export { knownQuota, rememberQuota } from "../cloud-agent/quota-known";

// 选人时补额度 (#1783): 回填最近读数后 pick 仍空, 只单查排在前面的几个空闲候选, 总共等这么久; 不新增轮询
export const PICK_FILL_MAX = 3;
export const PICK_FILL_MS = 6_000;

type Read = (a: CtxGatewayAgent & { accountId: string }) => Promise<CloudQuotaAccount | undefined>;
type Apply = (a: CtxGatewayAgent, q: CloudQuotaAccount | undefined) => void;

const candidate = (a: CtxGatewayAgent): a is CtxGatewayAgent & { accountId: string } => !!a.accountId && !a.busy && !a.quotaOut && !a.refused && !a.localOnly && a.quotaLeft === undefined;

/** 可派的一个都没有时, 已接入的在前, 单查前 PICK_FILL_MAX 个额度未知的空闲候选; 到点没回的照旧未知, 晚到的不再改行。 */
export async function fillPick(uid: string, rows: CtxGatewayAgent[], read: Read, apply: Apply, waitMs = PICK_FILL_MS): Promise<CtxGatewayAgent[]> {
  if (dispatchPickCore(rows).pick.length) return rows;
  const list = rows.filter(candidate).sort((x, y) => Number(!!y.attached) - Number(!!x.attached)).slice(0, PICK_FILL_MAX);
  if (!list.length) return rows;
  let open = true;
  const one = async (a: CtxGatewayAgent & { accountId: string }) => {
    const q = await read(a).catch(() => undefined);
    if (!open || !q || q.error) return;
    delete a.quotaError;
    apply(a, q);
    markRows(uid, [a], new Map([[a.accountId, q]]));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((r) => (timer = setTimeout(r, waitMs)));
  await Promise.race([Promise.all(list.map(one)), late]);
  open = false;
  if (timer) clearTimeout(timer);
  return rows;
}

/** 同时最多 limit 个在跑, 依次跑完 items。 */
export async function eachLimit<T>(items: T[], limit: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++] as T);
  }));
}
