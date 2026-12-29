import { BGM_CODE_BAD_TOKEN, BGM_CODE_UNLINKED, BGM_COLLECTION_LABEL, type BgmCollectionType, type ViewNode, type ViewRow, type ViewTone } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import { ui } from "../plugins/sdk/view";
import { MIN, PAGE_CALL, WB_BASE_MS, WB_BATCH } from "./constants";
import type { BgmEp } from "./model";
import { epsKey, type BgmService } from "./service";
import type { WbDue, WbKind, WbRow } from "./writeback";

// 本地待写汇总 (#983): 进度 (#927), 收藏状态 (#939), 评价 (#947), 单集 (#942) 四种, 主页一处逐条列状态, 可单条或全部重试
export type Outbox = { progress: number; want: number; review: number; ep: number; error?: string };

export function outboxOf(svc: BgmService, u: string): Outbox {
  const p = svc.store.pending(u);
  const w = svc.store.wants(u);
  const r = svc.store.reviews(u);
  const e = svc.eps?.pending(u) ?? [];
  const error = [...p, ...w, ...r, ...e].find((x) => x.error)?.error;
  return { progress: p.length, want: w.length, review: r.length, ep: e.length, ...(error ? { error } : {}) };
}

export const outboxTotal = (o: Outbox) => o.progress + o.want + o.review + o.ep;

/** 主页待写回条的说法: 只有进度时沿用 #927 的说法。 */
export function outboxText(o: Outbox): string {
  if (!o.want && !o.review && !o.ep) return `${o.progress} 部的进度先记在本地, 还没写回 bgm.tv。${o.error ?? ""}`;
  const parts = [o.progress ? `进度 ${o.progress} 部` : "", o.want ? `收藏状态 ${o.want} 部` : "", o.review ? `评价 ${o.review} 部` : "", o.ep ? `单集 ${o.ep} 集` : ""].filter(Boolean);
  return `${outboxTotal(o)} 项改动先记在本地 (${parts.join(", ")}), 还没写回 bgm.tv。${o.error ?? ""}`;
}

const minutes = (ms: number) => (ms < MIN ? "马上" : `约 ${Math.ceil(ms / MIN)} 分钟后`);
const RELINK = "Bangumi 授权失效了, 更换令牌后自动续写";

/** 一条写回状态的说法与色调; 没有状态行 (旧数据) 按待写表里的原因说。 */
export function wbState(w: WbRow | null, now: number, error = ""): { text: string; tone: ViewTone } {
  if (!w) return { text: error ? `待写回: ${error}` : "待写回", tone: "warning" };
  if (w.state === "ok") return { text: "已同步", tone: "success" };
  if (w.state === "auth") return { text: RELINK, tone: "danger" };
  if (w.state === "fail") return { text: `写回失败: ${w.error}`, tone: "danger" };
  if (!w.tries) return { text: "正在写回 bgm.tv", tone: "warning" };
  return { text: `待写回: ${w.error}, ${minutes(w.next - now)}自动重试`, tone: "warning" };
}

/** 详情与评价里待写回条的后半句。 */
export function wbNote(svc: BgmService, u: string, kind: WbKind, id: number, error = ""): string {
  const w = svc.wb?.row(u, kind, id) ?? null;
  return w ? wbState(w, svc.now()).text : error;
}

type Item = { kind: WbKind; id: number; subject: number; what: string; error: string };

function epName(svc: BgmService, u: string, subject: number, ep: number): string {
  const hit = svc.store.cached(epsKey(u, subject));
  const e = hit ? (JSON.parse(hit.body) as BgmEp[]).find((x) => x.id === ep) : undefined;
  return e ? `第 ${e.sort} 集` : "单集";
}

function itemsOf(svc: BgmService, u: string): Item[] {
  const out: Item[] = [];
  for (const p of svc.store.pending(u)) out.push({ kind: "p", id: p.subject, subject: p.subject, what: `看到第 ${p.ep} 话`, error: p.error });
  for (const w of svc.store.wants(u)) out.push({ kind: "w", id: w.subject, subject: w.subject, what: `改成${BGM_COLLECTION_LABEL[w.type as BgmCollectionType] ?? "收藏"}`, error: w.error });
  for (const r of svc.store.reviews(u)) out.push({ kind: "r", id: r.subject, subject: r.subject, what: "评价", error: r.error });
  for (const e of svc.eps?.pending(u) ?? []) out.push({ kind: "e", id: e.ep, subject: e.subject, what: `${epName(svc, u, e.subject, e.ep)}${e.type ? "标记" : "取消标记"}`, error: e.error });
  return out;
}

const WHAT: Record<WbKind, string> = { p: "进度", w: "收藏状态", r: "评价", e: "单集" };

/** 主页待写回: 有没写上的才出现; 逐条写 番名, 改了什么, 状态, 每条可重试 (授权失效的给更换令牌); 刚同步的也列出来。name 按条目 id 给番名。 */
export function outboxNodes(svc: BgmService, u: string, name: (subject: number) => string): ViewNode[] {
  const box = outboxOf(svc, u);
  if (!outboxTotal(box)) return [];
  const now = svc.now();
  const rows: ViewRow[] = itemsOf(svc, u).map((it) => {
    const w = svc.wb?.row(u, it.kind, it.id) ?? null;
    const s = wbState(w, now, it.error);
    const act = w?.state === "auth" ? ui.action(PAGE_CALL.repat, "更换令牌") : ui.action(PAGE_CALL.sync, "重试", { args: { kind: it.kind, id: it.id } });
    return { id: `${it.kind}${it.id}`, title: name(it.subject), subtitle: it.what, value: s.text, tone: s.tone, actions: [act], pin: true };
  });
  for (const w of svc.wb?.rows(u) ?? []) {
    if (w.state === "ok") rows.push({ id: `${w.kind}${w.id}`, title: name(w.subject), subtitle: WHAT[w.kind], value: "已同步", tone: "success", dim: true });
  }
  return [ui.banner("warning", outboxText(box), { title: "待写回", action: ui.action(PAGE_CALL.sync, "重试写回") }), ui.list(rows)];
}

/**
 * 重试: 带 kind 与 id 只重写那一条, 否则全部 (写回失败与等授权的也重来); 就地等写完, 回包报实数。
 * 授权失效 (bad_token) 原样抛给调用方, 待写都留着; 评价的番已取消收藏时 flushReview 清掉这条并抛 bad_request, 当作已处理。
 */
export async function retryOutbox(svc: BgmService, u: string, only?: { kind: WbKind; id: number }): Promise<{ done: number; left: number; error?: string }> {
  const all = itemsOf(svc, u).filter((it) => !only || (it.kind === only.kind && it.id === only.id));
  if (only && !all.length) throw new ApiFail(400, CODE_BAD_REQUEST, "这条已经写上了");
  let done = 0;
  let error: string | undefined;
  for (const it of all) {
    svc.wb?.queued(u, it.kind, it.id, it.subject);
    try {
      const r = await svc.lane(u, it.subject, () => flushOne(svc, { u, ...it }));
      if (r.synced) done++;
      else error ??= r.error;
    } catch (e) {
      if (!(e instanceof ApiFail && e.code === CODE_BAD_REQUEST)) throw e;
    }
  }
  return { done, left: outboxTotal(outboxOf(svc, u)), ...(error ? { error } : {}) };
}

/** 按种类重写一条; 待写已不在 (写上了或被清掉) 记已同步。 */
export async function flushOne(svc: BgmService, d: WbDue): Promise<{ synced: boolean; error?: string }> {
  const { u, kind, id, subject } = d;
  if (kind === "w") return svc.flushWant(u, subject);
  if (kind === "r") return svc.flushReview(u, subject);
  if (kind === "e") return { synced: (await svc.eps?.retry(u, id, subject)) ?? true };
  const p = svc.store.pending(u).find((x) => x.subject === subject);
  if (!p) return (svc.synced(u, kind, id, subject), { synced: true });
  return svc.flush(u, subject, p.ep);
}

/** 闹钟或 cron 到点: 重写到期的待写 (每次最多 WB_BATCH 条, 同一部番仍走串行队), 再按最早的下次时间排闹钟; 返回处理的条数。 */
export async function retryDue(svc: BgmService): Promise<number> {
  const wb = svc.wb;
  if (!wb) return 0;
  wb.prune();
  const due = wb.due(WB_BATCH);
  const users = new Set<string>();
  for (const d of due) {
    users.add(d.u);
    await svc.lane(d.u, d.subject, () => flushOne(svc, d)).catch((e: unknown) => {
      // bgm 的错 flush 里已记; 没连接等重新连接, 别的程序错停下等手动重试, 都不能留在到期里反复空转
      if (e instanceof ApiFail && e.code === BGM_CODE_UNLINKED) return wb.stop(d.u, d, "auth", e.message);
      if (e instanceof ApiFail && e.code !== BGM_CODE_BAD_TOKEN && e.code !== CODE_BAD_REQUEST) return wb.stop(d.u, d, "fail", e.message);
      if (!(e instanceof ApiFail)) (console.error("bgm 重写待写失败:", e), wb.stop(d.u, d, "fail", e instanceof Error ? e.message : String(e)));
    });
  }
  for (const u of users) svc.settled(u);
  const next = wb.earliest();
  if (next !== null) svc.arm?.(Math.max(next, svc.now() + WB_BASE_MS));
  return due.length;
}
