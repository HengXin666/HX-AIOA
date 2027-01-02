import type { PresenceEntry } from "@hx-aioa/protocol";
import { HEARTBEAT_MS } from "./constants";

// 重连抖动 (#1166): 等待时间再加 0–50% 随机, 部署时各端不在同一秒挤回来
export const RECONNECT_JITTER = 0.5;

export function withJitter(ms: number, rand: () => number = Math.random): number {
  return Math.round(ms * (1 + RECONNECT_JITTER * rand()));
}

/** 半死判定 (#1166): 发出的 ping 之后一个心跳周期内没收到任何帧 (含 pong); 没在等回音时不算。 */
export function pongLate(pingAt: number, heardAt: number, now: number, waitMs = HEARTBEAT_MS): boolean {
  return pingAt > 0 && heardAt < pingAt && now - pingAt > waitMs;
}

/**
 * 睡眠唤醒 (#2403 Web 实时): 心跳定时器两次之间隔了两个周期以上, 说明这段时间页面或机器睡过 (合盖, 系统挂起, 后台冻结);
 * 连接多半已半死却还没报关闭, 不等下一个周期, 当场发 ping 探活 (PROBE_MS 内没回音就重建并带 since 补发)。ping 由服务端自动回 pong, 不叫醒 DO, 不计请求。
 */
export function slept(tickAt: number, now: number, every = HEARTBEAT_MS): boolean {
  return tickAt > 0 && now - tickAt > every * 2;
}

// 新连接后的补帧宽限 (#2403 Web 实时): welcome 之后服务端紧接着补此刻有状态的群 (在线状态, 进行中的回合卡), 其余群视为没有。
// 改前 welcome 当场清空: 补帧到之前那一下, 一件事一张卡的头行读不到在线状态, 落回 "已回复", "N 个 Agent 工作中" 归零, 随后又变回来 (刚醒的服务端重建工作状态还要再等一会儿);
// 现在断线前留下的群先不清, 补到的换新, 宽限到点还没补到的才清。只是一个本地定时器, 不问服务端。
export const RESYNC_GRACE_MS = 3_000;

type Later = (fn: () => void, ms: number) => unknown;

export class ResyncGrace {
  private pending = new Set<string>();
  private timer: unknown;

  /** drop: 宽限到点还没补到的群; later / cancel 可换成假的 (自测)。 */
  constructor(
    private readonly drop: (keys: string[]) => void,
    private readonly later: Later = (fn, ms) => setTimeout(fn, ms),
    private readonly cancel: (t: unknown) => void = (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  ) {}

  /** 收到 welcome: keys 是断线前手上有的群, 宽限内没补到的到点清掉。 */
  start(keys: Iterable<string>): void {
    this.cancel(this.timer);
    this.pending = new Set(keys);
    if (this.pending.size) this.timer = this.later(() => this.flush(), RESYNC_GRACE_MS);
  }

  /** 这个群补到了新帧: 以新帧为准, 不再清。 */
  heard(key: string): void {
    this.pending.delete(key);
  }

  /** 还在等补帧的群 (自测与调试用)。 */
  waiting(): string[] {
    return [...this.pending];
  }

  flush(): void {
    this.cancel(this.timer);
    const keys = [...this.pending];
    this.pending.clear();
    if (keys.length) this.drop(keys);
  }

  stop(): void {
    this.cancel(this.timer);
    this.pending.clear();
  }
}

/**
 * 上次重算 (from) 到此刻之间有没有 Agent 过了等回调的截止 (work.due, 到点本机翻成超时, #681)。
 * 有就要把这个群的在线状态换成新对象: 界面按对象读 (useSyncExternalStore), 同一个对象不重画, 截止过了卡头行与胶囊还停在 工作中 (#2403)。
 */
export function duePassed(typing: readonly PresenceEntry[], from: number, now: number): boolean {
  return typing.some((e) => e.work?.due !== undefined && e.work.due > from && e.work.due <= now);
}
