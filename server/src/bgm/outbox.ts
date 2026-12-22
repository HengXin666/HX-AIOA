import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { BgmService } from "./service";

// 本地待写汇总 (#983): 进度 (#927), 收藏状态 (#939), 评价 (#947) 三种, 主页一处提示一次重试
export type Outbox = { progress: number; want: number; review: number; error?: string };

export function outboxOf(svc: BgmService, u: string): Outbox {
  const p = svc.store.pending(u);
  const w = svc.store.wants(u);
  const r = svc.store.reviews(u);
  const error = [...p, ...w, ...r].find((x) => x.error)?.error;
  return { progress: p.length, want: w.length, review: r.length, ...(error ? { error } : {}) };
}

export const outboxTotal = (o: Outbox) => o.progress + o.want + o.review;

/** 主页待写回条的说法: 只有进度时沿用 #927 的说法。 */
export function outboxText(o: Outbox): string {
  if (!o.want && !o.review) return `${o.progress} 部的进度先记在本地, 还没写回 bgm.tv。${o.error ?? ""}`;
  const parts = [o.progress ? `进度 ${o.progress} 部` : "", o.want ? `收藏状态 ${o.want} 部` : "", o.review ? `评价 ${o.review} 部` : ""].filter(Boolean);
  return `${outboxTotal(o)} 项改动先记在本地 (${parts.join(", ")}), 还没写回 bgm.tv。${o.error ?? ""}`;
}

/**
 * 一次重试全部待写: 进度走 retryAll, 收藏状态与评价逐条重写; 授权失效 (bad_token) 原样抛给调用方, 待写都留着。
 * 评价的番已取消收藏时 svc.review 会清掉这条并抛 bad_request, 这里吞掉当作已处理。
 */
export async function retryOutbox(svc: BgmService, u: string): Promise<{ done: number; left: number; error?: string }> {
  let done = 0;
  let error: string | undefined;
  for (const p of await svc.retryAll(u)) {
    if (p.synced) done++;
    else error ??= p.error;
  }
  for (const w of svc.store.wants(u)) {
    const r = await svc.collect(u, w.subject, w.type);
    if (r.synced) done++;
    else error ??= r.error;
  }
  for (const d of svc.store.reviews(u)) {
    try {
      const r = await svc.review(u, d.subject, { rate: d.rate, comment: d.comment, tags: d.tags });
      if (r.synced) done++;
      else error ??= r.error;
    } catch (e) {
      if (!(e instanceof ApiFail && e.code === CODE_BAD_REQUEST)) throw e;
    }
  }
  return { done, left: outboxTotal(outboxOf(svc, u)), ...(error ? { error } : {}) };
}
