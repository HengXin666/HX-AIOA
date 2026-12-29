import { BGM_COLLECTION_LABEL, type BgmCollectionType, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST } from "../constants";
import { ApiFail } from "../http";
import type { ViewArgs } from "../plugins/sdk/types";
import { homePatch } from "./home";
import type { BgmService } from "./service";
import { arrange, findIn, keepShelves, localOverlay, snapshot, WATCHED, WATCHING, type Overlay, type Shelves } from "./tabs";

// 主页上的写动作 (#bgm2): 看完第 n 话与长按改状态; 写前先拍缓存快照, 回包只带受影响分组的局部替换 (patch), 不整页刷新

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** 条目 id: 动作自带的 subject, 或宿主给海报菜单带上的 poster (海报 id)。 */
function subjectOf(args: ViewArgs): number {
  const id = typeof args.subject === "number" ? args.subject : Number(str(args.poster));
  if (!Number.isInteger(id) || id <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目");
  return id;
}

/** 这部番本地已没有待写 (真写上了); 后台写回时回包那刻还在写, 不能把叠加值当成 bgm 的数据存进缓存, 否则读时会当成 bgm 已追上把待写清掉。 */
const landed = (svc: BgmService, uid: string, id: number) => !svc.store.pending(uid).some((p) => p.subject === id) && !svc.store.wants(uid).some((w) => w.subject === id);

/** 写完拼 patch; 写上了把分好的几类写回缓存 (下一次重取不转圈)。 */
async function reply(svc: BgmService, uid: string, got: Shelves, o: Overlay, types: Set<BgmCollectionType>, toast: string, keep: boolean, tag: string): Promise<ViewReply> {
  if (keep) keepShelves(svc, uid, arrange(got, o), types);
  const patch = await homePatch(svc, uid, got, o, types, tag);
  return patch ? { toast, patch } : { toast };
}

/**
 * 主页看完第 ep 话: 先记本地再写回; 看完最后一话 (有总集数) 自动改成看过并提示 "已移到看过", 卡片移出在看。
 * 回包只换在看分组 (与今日更新), 自动转看过时连看过分组一起换。
 */
export async function nextHome(svc: BgmService, uid: string, args: ViewArgs): Promise<ViewReply> {
  const id = subjectOf(args);
  const ep = args.ep;
  if (typeof ep !== "number" || !Number.isInteger(ep) || ep <= 0) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少条目或集数");
  const got = await snapshot(svc, uid);
  const o = localOverlay(svc, uid, got);
  const c = findIn(got, o, id);
  const r = await svc.progress(uid, id, ep);
  o.eps.set(id, ep);
  if (r.synced) o.local.delete(id);
  else o.local.add(id);
  const types = new Set<BgmCollectionType>([WATCHING]);
  let toast = r.synced ? `已记看完第 ${ep} 集` : `进度先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 可以重试写回`;
  const last = c?.subject.eps !== undefined && ep >= c.subject.eps;
  let keep = r.synced;
  if (last && c.type === WATCHING) {
    const w = await svc.collect(uid, id, WATCHED);
    o.moves.set(id, WATCHED);
    types.add(WATCHED);
    if (!w.synced) o.local.add(id);
    keep = keep && w.synced;
    toast = w.synced && r.synced ? "已移到看过" : `已移到看过, 先记在本地, bgm.tv 没写上 (${w.error ?? r.error ?? ""}), 可以重试写回`;
  }
  return reply(svc, uid, got, o, types, toast, keep && landed(svc, uid, id), str(args.tag));
}

/**
 * 海报菜单改状态: 想看 / 在看 / 看过 / 搁置 / 抛弃; all 时先把集数标满。回包换原来那类与新那类两个分组。
 */
export async function markHome(svc: BgmService, uid: string, args: ViewArgs): Promise<ViewReply> {
  const id = subjectOf(args);
  const type = args.type;
  if (typeof type !== "number" || !(type in BGM_COLLECTION_LABEL)) throw new ApiFail(400, CODE_BAD_REQUEST, "收藏状态只能是 1 到 5");
  const to = type as BgmCollectionType;
  const label = BGM_COLLECTION_LABEL[to];
  if (!svc.status(uid).linked) return { toast: `先连接 Bangumi, 再改成${label}` };
  const got = await snapshot(svc, uid);
  const o = localOverlay(svc, uid, got);
  const c = findIn(got, o, id);
  const eps = args.all === true ? c?.subject.eps : undefined;
  const p = eps ? await svc.progress(uid, id, eps) : null;
  if (eps) o.eps.set(id, eps);
  const r = await svc.collect(uid, id, to);
  o.moves.set(id, to);
  const synced = r.synced && (!p || p.synced);
  if (synced) o.local.delete(id);
  else o.local.add(id);
  const types = new Set<BgmCollectionType>([to, ...(c ? [c.type] : [])]);
  const done = p && !p.synced ? `, 集数先记在本地 (${p.error ?? ""})` : p ? `, ${eps} 话都标看过了` : "";
  const toast = r.synced ? `已移到${label}${done}` : `状态先记在本地, bgm.tv 没写上 (${r.error ?? ""}), 可以重试写回${done}`;
  return reply(svc, uid, got, o, types, toast, synced && landed(svc, uid, id), str(args.tag));
}
