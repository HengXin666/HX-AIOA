import { CLOUD_QUOTA_TEXT, cloudQuotaLines, type CloudAccountQuota, type CtxChatBot, type PresenceEntry } from "@hx-aioa/protocol";
import { useEffect, useRef } from "react";
import { useUser } from "../../app/hooks";
import { KitLoading } from "../kit";
import type { KitCell } from "../kit/data";
import { useAccountQuotas } from "../cloudagent/quotaQueue";
import { botQuotaKey, railQuotaKeys, touchRailQuota, workingIds } from "./rail-model";


/** 切点 ui.chat.rail.agent.quota 的画法 (#688, 算法是协议 cloudQuotaLines): 读中一段骨架, 取不到不画, 每项一段 "今日 剩 72% · 00:00 刷新" */
export function railQuotaFacts(q: CloudAccountQuota | null | undefined, now: number): KitCell[] | undefined {
  if (q === undefined) return [{ label: "", value: <KitLoading inline label={CLOUD_QUOTA_TEXT.loading} /> }];
  const lines = cloudQuotaLines(q, now);
  return lines.length ? lines.map((l) => ({ label: l.label, value: l.value, tone: l.tone, hint: l.title })) : undefined;
}

/** 右栏每个云 Agent 行的额度: 与插件左栏, 接入窗口共用按账号的缓存与并发; 右栏开着就算在看 */
export function useRailQuota(bots: readonly CtxChatBot[], pres?: { typing: readonly PresenceEntry[] }): (b: CtxChatBot) => KitCell[] | undefined {
  const me = useUser()?.id;
  const quotas = useAccountQuotas(railQuotaKeys(bots, me), undefined, true);
  const busy = workingIds(pres?.typing ?? [], Date.now());
  const prev = useRef<string[] | null>(null);
  const sig = busy.join("|");
  useEffect(() => {
    if (prev.current) touchRailQuota(bots, me, prev.current, busy);
    prev.current = busy;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return (b) => {
    const k = b.issuer.id === me ? botQuotaKey(b) : undefined;
    return k ? railQuotaFacts(quotas[`${k.gw}/${k.id}`], Date.now()) : undefined;
  };
}
