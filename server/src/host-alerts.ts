import { FIELD_DISK, type HostCard, type NavTarget, type SourceRef } from "@hx-aioa/protocol";
import { DEFAULT_TZ, HOST_DISK_HOT, HOST_DISK_OK } from "./constants";
import type { Core } from "./core";
import { currentNoticeEv, emitNotice, type NoticeIn } from "./notice/emit";

// 主机离线 / 恢复与磁盘高占用进铃铛 (经切点 notice.emit): 只在状态翻转时发或原地改, 不加定时, 探针不改
export const HOST_ALERT: SourceRef = { id: "system:host-alert", name: "主机", icon: "monitor" };
const OFF = "off";
const DISK = "disk";
const HOSTS = "hosts";
const MIN_MS = 60_000;

// off: 开着的离线提醒从何时离线; disk: 开着磁盘提醒; 内存缓存, 冷唤醒后第一次碰到这台主机按通知本身补回
type State = { off?: number; disk?: boolean };
type Alerts = { state: Map<string, State>; loading: Map<string, Promise<State>> };
const perCore = new WeakMap<Core, Alerts>();

const alertsOf = (core: Core): Alerts => {
  let a = perCore.get(core);
  if (!a) perCore.set(core, (a = { state: new Map(), loading: new Map() }));
  return a;
};

const keyOf = (what: string, subject: string) => `${what}:${subject}`;
const openOf = (subject: string, field?: string): NavTarget => ({ to: "res", path: field ? [HOSTS, subject, field] : [HOSTS, subject] });
const clock = (t: number) => new Intl.DateTimeFormat("zh-CN", { timeZone: DEFAULT_TZ, hourCycle: "h23", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(t);
const minutes = (ms: number) => Math.max(1, Math.round(ms / MIN_MS));
const pct = (v: number) => `${Math.round(v)}%`;

// 主机是主人的资源 (资源页与删除只给主人), 提醒进主人的收件箱
const base = (core: Core, key: string) => ({ uid: core.users.ownerId(), via: HOST_ALERT, kind: HOST_ALERT.id, level: "need_me" as const, key });
const emit = (core: Core, x: NoticeIn) => emitNotice(core, x).catch((e: unknown) => console.error("主机提醒失败:", x.key, e));

async function stateOf(core: Core, subject: string): Promise<State> {
  const a = alertsOf(core);
  const hit = a.state.get(subject);
  if (hit) return hit;
  let p = a.loading.get(subject);
  if (!p) {
    p = (async () => {
      const uid = core.users.ownerId();
      const [off, disk] = await Promise.all([OFF, DISK].map((w) => currentNoticeEv(core, { kind: HOST_ALERT.id, uid, key: keyOf(w, subject) })));
      const s: State = {};
      if (off && !off.resolved) s.off = off.ts;
      if (disk && !disk.resolved) s.disk = true;
      a.state.set(subject, s);
      a.loading.delete(subject);
      return s;
    })();
    a.loading.set(subject, p);
  }
  return p;
}

/** 探针断开 (hub-release): 一台主机只开一条离线提醒, 要我知道并响。 */
export async function hostOffline(core: Core, card: HostCard, now = Date.now()): Promise<void> {
  const s = await stateOf(core, card.subject);
  if (s.off !== undefined) return;
  s.off = now;
  await emit(core, { ...base(core, keyOf(OFF, card.subject)), title: `${card.subject} 离线`, text: `最后在线 ${clock(now)}, 点开看主机详情`, open: openOf(card.subject) });
}

/** 探针的主机帧 (metrics.host 之后): 离线提醒原地改成已恢复并闭环; 磁盘到 HOST_DISK_HOT 开一条, 回落到 HOST_DISK_OK 以下闭环。闭环都静默。 */
export async function hostSeen(core: Core, card: HostCard, now = Date.now()): Promise<void> {
  const s = await stateOf(core, card.subject);
  const jobs: Promise<unknown>[] = [];
  if (s.off !== undefined) {
    const gone = minutes(now - s.off);
    delete s.off;
    jobs.push(emit(core, { ...base(core, keyOf(OFF, card.subject)), title: `${card.subject} 已恢复, 离线 ${gone} 分钟`, text: `${clock(now)} 重新连上`, open: openOf(card.subject), resolved: true }));
  }
  const disk = card.last?.values[FIELD_DISK];
  if (disk !== undefined && disk >= HOST_DISK_HOT && !s.disk) {
    s.disk = true;
    jobs.push(emit(core, { ...base(core, keyOf(DISK, card.subject)), title: `${card.subject} 磁盘 ${pct(disk)}`, text: `磁盘占用到 ${pct(disk)} (阈值 ${HOST_DISK_HOT}%), 点开看磁盘走势`, open: openOf(card.subject, FIELD_DISK) }));
  } else if (disk !== undefined && disk < HOST_DISK_OK && s.disk) {
    s.disk = false;
    jobs.push(emit(core, { ...base(core, keyOf(DISK, card.subject)), title: `${card.subject} 磁盘已回落到 ${pct(disk)}`, text: `磁盘占用回到 ${HOST_DISK_OK}% 以下`, open: openOf(card.subject, FIELD_DISK), resolved: true }));
  }
  await Promise.all(jobs);
}

/** 删除主机: 开着的提醒原地闭环, 内存状态清掉。 */
export async function hostForget(core: Core, subject: string): Promise<void> {
  const s = await stateOf(core, subject);
  const jobs: Promise<unknown>[] = [];
  if (s.off !== undefined) jobs.push(emit(core, { ...base(core, keyOf(OFF, subject)), title: `${subject} 已删除`, text: "主机已删除, 离线提醒关闭", resolved: true }));
  if (s.disk) jobs.push(emit(core, { ...base(core, keyOf(DISK, subject)), title: `${subject} 已删除`, text: "主机已删除, 磁盘提醒关闭", resolved: true }));
  alertsOf(core).state.delete(subject);
  await Promise.all(jobs);
}
