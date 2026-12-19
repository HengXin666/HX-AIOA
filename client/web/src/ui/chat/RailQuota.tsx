import { CLOUD_QUOTA_TEXT, cloudQuotaLines, type CloudAccountQuota, type CtxChatBot } from "@hx-aioa/protocol";
import { useUser } from "../../app/hooks";
import { KitLoading } from "../kit";
import type { KitCell } from "../kit/data";
import { quotaWhy, useAccountQuotas, type QuotaKey } from "../cloudagent/quotaQueue";

const keyOf = (b: CtxChatBot): QuotaKey | undefined => (b.joined && b.target?.accountId ? { gw: b.target.gateway, id: b.target.accountId } : undefined);

/** 只查我接入的: 网关账号是接入人的, 别人查会被拒, 也不该看到 */
export function railQuotaKeys(bots: readonly CtxChatBot[], me: string | undefined): QuotaKey[] {
  return bots.flatMap((b) => (b.issuer.id === me ? (keyOf(b) ?? []) : []));
}

/**
 * 切点 ui.chat.rail.agent.quota 的画法 (#688, 算法是协议 cloudQuotaLines): 读中一段骨架, 每项一段 "今日 剩 72% · 00:00 刷新";
 * 取不到 (超时或请求失败, p12) 画一段 "额度取不到", 原因 why 放悬停, 不再一直转圈或悄悄空着。
 */
export function railQuotaFacts(q: CloudAccountQuota | null | undefined, now: number, why?: string): KitCell[] | undefined {
  if (q === undefined) return [{ label: "", value: <KitLoading inline label={CLOUD_QUOTA_TEXT.loading} /> }];
  if (q === null) return [{ label: "", value: CLOUD_QUOTA_TEXT.missing, tone: "muted", ...(why ? { hint: why } : {}) }];
  const lines = cloudQuotaLines(q, now);
  return lines.length ? lines.map((l) => ({ label: l.label, value: l.value, tone: l.tone, hint: l.title })) : undefined;
}

/** 右栏每个云 Agent 行的额度: 与插件左栏, 接入窗口共用按账号的缓存与并发 */
export function useRailQuota(bots: readonly CtxChatBot[]): (b: CtxChatBot) => KitCell[] | undefined {
  const me = useUser()?.id;
  const quotas = useAccountQuotas(railQuotaKeys(bots, me));
  return (b) => {
    const k = b.issuer.id === me ? keyOf(b) : undefined;
    const q = k ? quotas[`${k.gw}/${k.id}`] : undefined;
    return k ? railQuotaFacts(q, Date.now(), q === null ? quotaWhy(k.gw, k.id) : undefined) : undefined;
  };
}
