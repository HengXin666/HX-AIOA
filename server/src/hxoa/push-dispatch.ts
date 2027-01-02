import { HXOA_LEDGER_COLL, HXOA_PLUGIN, ledgerRoomOf, type BindingVerdict, type HxoaDispatch, type HxoaPushMsg, type PDataSyncFrame } from "@hx-aioa/protocol";
import { OWNER_NAME } from "../constants";
import type { Core } from "../core";
import { toAccount } from "../plugins/notify";
import type { BindingStep } from "../topic/binding-store";
import type { HxoaHub } from "./plugin";

// hxoa 派活上报 (#2622, docs/api/ledger-report.md): 每条派活一行, 记在接入主人的虚拟群 ledger:<uid>, 键 (接入, id) 算出固定的 seq
// 群消息 seq 与登记时刻 (毫秒) 都远小于 2^52, 派活行放在 [2^52, 2^52 + 2^51), 撞了 (两个键同一格) 往后探几格
const SEQ_BASE = 2 ** 52;
const SEQ_RANGE = 2n ** 51n;
const PROBE_MAX = 8;
const FNV64_OFFSET = 0xcbf29ce484222325n;
const FNV64_PRIME = 0x100000001b3n;
const MASK64 = (1n << 64n) - 1n;
const enc = new TextEncoder();

/** `${conn}\0${id}` 的 FNV-1a 64 位散列 (与运行环境无关的稳定值)。 */
function hash64(s: string): bigint {
  let h = FNV64_OFFSET;
  for (const b of enc.encode(s)) h = ((h ^ BigInt(b)) * FNV64_PRIME) & MASK64;
  return h;
}

/** 这条派活第 probe 个候选 seq; probe 0 即它本来的位置。 */
export const dispatchSeq = (conn: string, id: string, probe = 0): number => SEQ_BASE + Number((hash64(`${conn}\u0000${id}`) + BigInt(probe)) % SEQ_RANGE);

/** 这条派活在主人虚拟群里的行位: 已有它的行, 或第一个空位; 探满了返回 null (实际碰不到)。 */
function slotOf(core: Core, room: string, conn: string, id: string): { seq: number; known: boolean } | null {
  for (let i = 0; i < PROBE_MAX; i++) {
    const seq = dispatchSeq(conn, id, i);
    const b = core.chats.bindings.get(room, seq);
    if (!b) return { seq, known: false };
    if (b.dispatch?.conn === conn && b.dispatch.id === id) return { seq, known: true };
  }
  return null;
}

const nameOf = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u?.display || u?.name || OWNER_NAME;
};

/** 整个推送体先核一遍: 第一次上报 (库里没有, 批里前面也没带过原文) 必须带 text; 不合格给中文原因, 整体 400 不部分生效。 */
export function dispatchMissing(core: Core, uid: string, conn: string, msgs: HxoaPushMsg[]): string | null {
  const room = ledgerRoomOf(uid);
  const texted = new Set<string>();
  for (const [i, m] of msgs.entries()) {
    if (m.type !== "dispatch") continue;
    if (m.text) texted.add(m.id);
    if (texted.has(m.id)) continue;
    const slot = slotOf(core, room, conn, m.id);
    if (!slot) return `msgs[${i}].id: 盘面这一格已满, 换一个 id`;
    if (!slot.known) return `${msgs.length > 1 ? `msgs[${i}].` : ""}text: 这条派活第一次上报, 要带任务原文`;
  }
  return null;
}

/** 一条派活上报并进它那一行; 没变 (重放, 比已记的旧) 不写返回 false; 写了给主人界面推一帧, 开着的盘面重读第一页。 */
export function takeDispatch(core: Core, uid: string, conn: string, msg: HxoaDispatch, now: number): boolean {
  const room = ledgerRoomOf(uid);
  const slot = slotOf(core, room, conn, msg.id);
  if (!slot) return false;
  const { type: _t, server: _s, ...rep } = msg;
  const steps: BindingStep[] = [];
  core.chats.bindings.apply(room, slot.seq, { kind: "dispatch-report", conn, name: nameOf(core, uid), ...rep }, steps);
  if (!steps.length) return false;
  toAccount(core, uid, { t: "pdata_sync", plugin: HXOA_PLUGIN, coll: HXOA_LEDGER_COLL, rev: now } satisfies PDataSyncFrame);
  return true;
}

// 推送回应里带的打回 (docs/api/ledger-report.md): 告诉到哪一刻记在行上 (dispatch.toldAt, 只在真有要说的时候写一次);
// 这条接入 "有没说的" 记在推送登记行的 due 列 (每条推送本来就读这一行, 不多读), 主人打回时置上, 说完放下; 没置上时不读盘面的行
export type DispatchReview = { id: string; verdict: BindingVerdict; note?: string; at: number };
type Due = { room: string; seq: number; review: DispatchReview };
const hubOf = (core: Core) => core.l2a.get(HXOA_PLUGIN) as HxoaHub;

/** 主人打回了这条接入上报的行: 下一条进到 Hub 的推送回应带上。 */
export const reviewDue = (core: Core, conn: string): void => hubOf(core).push.markDue(conn, true);

/** 这条接入该说而还没说的打回 (打回时刻晚于已告诉的), 不写库; 标记在却没有了就放下。 */
export function reviewsDue(core: Core, uid: string, conn: string): Due[] {
  const hub = hubOf(core);
  if (!hub.push.get(conn)?.due) return [];
  const room = ledgerRoomOf(uid);
  const due = core.chats.bindings.ofRoom(room).flatMap((b) => {
    const d = b.dispatch;
    const r = b.review;
    if (d?.conn !== conn || r?.verdict !== "reject" || r.at <= (d.toldAt ?? -1)) return [];
    return [{ room, seq: b.seq, review: { id: d.id, verdict: r.verdict, ...(r.note ? { note: r.note } : {}), at: r.at } }];
  });
  if (!due.length) hub.push.markDue(conn, false);
  return due;
}

/** 这些打回已随回应告诉 hxoad: 各记 toldAt, 放下标记, 之后不再说。 */
export function reviewsTold(core: Core, conn: string, due: Due[]): DispatchReview[] {
  for (const d of due) core.chats.bindings.apply(d.room, d.seq, { kind: "told", at: d.review.at });
  hubOf(core).push.markDue(conn, false);
  return due.map((d) => d.review);
}
