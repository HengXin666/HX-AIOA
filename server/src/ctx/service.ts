import { CTX_CONTEXT_COUNT, CTX_MENTION_PREFIX, CTX_WORKING_TTL_S, MENTION_REASON, ctxDisplay, ctxMention, ctxSourceId, ctxTriggered, parseDispatch, sessionViaOf, type CtxGrant, type CtxTriggerFrame, type CtxTriggerPacket, type Envelope, type MentionDelivery, type MentionDeliveryState } from "@hx-aioa/protocol";
import { hopOf, senderUid } from "../bots";
import { legacyText } from "../legacy";
import type { Core } from "../core";
import { sendFrame } from "../sockets";
import { groupOf } from "../store";
import { CTX_HOP_MAX, CTX_RATE_PER_MIN, CTX_REVOKED_CODE, CTX_WS_TAG_PREFIX, ERR_CTX_TOKEN, SECOND_MS } from "./constants";
import { botName, mentionAllowed } from "./mention";
import { chainOf } from "./read";
import { dispatchMention, pruneGrants } from "./grant-points";
import { CtxStore } from "./store";
import { CtxReader } from "./view";

export type WsHost = Pick<DurableObjectState, "acceptWebSocket" | "getWebSockets">;
type Waiter = (ev: Envelope | null) => void;

const MINUTE_MS = 60_000;

/** 这条消息触发这把令牌吗: 结构化 @ 了它, 不是它自己 (同一颁发者的机器人之间可以显式 @ 交接), 机器人接力没超深度, 发送者在 mention 允许内, 群可见且没被过滤掉。 */
export function fires(rd: CtxReader, ev: Envelope): boolean {
  const g = rd.grant;
  if (ev.deleted || !g.perms.includes("listen") || !g.triggers.includes("mention")) return false;
  if (!ctxTriggered(ev, g.id)) return false;
  const core = rd.core;
  if (hopOf(ev) > CTX_HOP_MAX) return false;
  if (!mentionAllowed(core, g, ev)) return false;
  return rd.sees(groupOf(ev) ?? undefined) && rd.msg(ev) !== null;
}

/** 触发包: 触发消息 + 引用链 + 该群前 30 条, 显示名整包一致。 */
export function packetOf(rd: CtxReader, ev: Envelope, gap: boolean): CtxTriggerPacket {
  const room = groupOf(ev) ?? "";
  const d = (list: ReturnType<CtxReader["all"]>) => ctxDisplay(list, rd.names);
  const trigger = d(rd.all([ev]))[0]!;
  const p: CtxTriggerPacket = { trigger, chain: d(chainOf(rd, ev, room)), context: d(rd.all(rd.core.store.groupBefore(room, ev.seq, CTX_CONTEXT_COUNT))), cursor: ev.seq };
  if (gap) p.gap = true;
  return p;
}

// 外接令牌的运行态: 令牌表, 长轮询等待者 (内存), 休眠 WS 按 tag 找; 只有 @ 到 ctx:<id> 的消息才会碰这里
export class CtxService {
  readonly store: CtxStore;
  private readonly waiters = new Map<string, Set<Waiter>>();
  private readonly rate = new Map<string, { minute: number; count: number }>();

  constructor(sql: SqlStorage, readonly host: WsHost | null, private readonly core: () => Core) {
    this.store = new CtxStore(sql);
  }

  /** 按分钟计数; key 是令牌 id, 单独定额的接口加前缀 (如 search)。 */
  allow(key: string, now = Date.now(), max = CTX_RATE_PER_MIN): boolean {
    const minute = Math.floor(now / MINUTE_MS);
    const cur = this.rate.get(key);
    if (!cur || cur.minute !== minute) {
      this.rate.set(key, { minute, count: 1 });
      return true;
    }
    cur.count += 1;
    return cur.count <= max;
  }

  /** 落库后调用: 只看 mentions 里的 ctx:<id>, 其余消息直接返回; 正文是 "做 #N" 的先过派活切点 (#612 P11), 没人接再照普通 @ 送达。 */
  onSaved(ev: Envelope): void {
    const ids = new Set((ev.mentions ?? []).filter((m) => m.startsWith(CTX_MENTION_PREFIX)).map((m) => m.slice(CTX_MENTION_PREFIX.length)));
    const cmd = ids.size && !ev.deleted ? parseDispatch(legacyText(ev)) : null;
    for (const id of ids) {
      const g = this.store.grant(id);
      if (!g || g.expires <= Date.now() || !this.core().users.get(g.uid)) continue;
      const rd = new CtxReader(this.core(), g);
      const hit = fires(rd, ev);
      // 派活只认人说的 (机器人接力 hop > 0 的不算), 免得 Agent 之间互相派活
      if (cmd && !hopOf(ev) && ctxTriggered(ev, id) && rd.sees(groupOf(ev) ?? undefined)) void this.dispatchOr(rd, ev, cmd, hit);
      else if (hit) this.deliver(rd, ev);
    }
  }

  private deliver(rd: CtxReader, ev: Envelope): void {
    const g = rd.grant;
    const woke = this.wake(g.id, ev);
    if (this.push(g, rd, ev) || woke) this.delivered(g, ev);
  }

  /** 派活 (切点 workspace.dispatch): 接了 (派出去或回了拒绝) 就不再当普通 @ 送给 Agent。 */
  private async dispatchOr(rd: CtxReader, ev: Envelope, cmd: NonNullable<ReturnType<typeof parseDispatch>>, hit: boolean): Promise<void> {
    const core = this.core();
    let handled = false;
    try {
      const x = { grant: rd.grant, channel: groupOf(ev) ?? "", seq: ev.seq, by: senderUid(core, ev) ?? "", issue: cmd.issue, mode: cmd.mode, text: legacyText(ev), now: Date.now() };
      handled = (await dispatchMention(core, x)).handled;
    } catch (e) {
      console.error("派活出错:", e);
    }
    if (!handled && hit) this.deliver(rd, ev);
  }

  /** 切点 agent.mention.status 的 core (#661): 令牌没了, 没接入, 不收 @ (只读或只接主人对话), 不收这人的 @, 没触发 (看不到或被过滤) 是失败; 送达记录到了这条是已送达, 否则等它来取。 */
  async status(x: { id: string; channel: string; seq: number }): Promise<MentionDelivery> {
    const core = this.core();
    const g = this.store.grant(x.id);
    const name = g ? await botName(core, g, x.channel) : x.id;
    const out = (state: MentionDeliveryState, reason?: string): MentionDelivery => ({ id: ctxMention(x.id), name, state, ...(reason ? { reason } : {}) });
    const ev = core.store.bySeq(x.seq);
    if (!g || g.expires <= Date.now() || !core.users.get(g.uid)) return out("failed", MENTION_REASON.gone);
    if (!g.joined) return out("failed", MENTION_REASON.pending);
    if (!g.perms.includes("listen") || !g.triggers.includes("mention")) return out("failed", g.target || sessionViaOf(g.product) === "manual" ? MENTION_REASON.owner : MENTION_REASON.readonly);
    if (!ev || !mentionAllowed(core, g, ev)) return out("failed", MENTION_REASON.denied);
    // 查的是人发的消息 (接力深度 0), 余下同 fires: 结构化 @ 了它, 看得到这个群, 没被过滤掉
    const rd = new CtxReader(core, g);
    if (ev.deleted || !ctxTriggered(ev, g.id) || !rd.sees(groupOf(ev) ?? undefined) || rd.msg(ev) === null) return out("failed", MENTION_REASON.missed);
    const cause = this.store.causeOf(g.id, x.channel);
    return cause && cause.seq >= x.seq ? out("delivered") : out("waiting", MENTION_REASON.waiting);
  }

  /** 触发包送到了监听者: 记下因果 (回帖接着它的深度), 该群显示机器人处理中。 */
  delivered(g: CtxGrant, ev: Envelope): void {
    const room = groupOf(ev);
    if (!room) return;
    this.store.noteCause(g.id, room, { seq: ev.seq, hop: hopOf(ev) });
    void this.working(g, room, true);
  }

  /** 处理中标记: 走在线状态的 "输入中", ttl 更长, 只在内存。 */
  async working(g: CtxGrant, room: string, on: boolean): Promise<void> {
    const core = this.core();
    const id = ctxSourceId(g.id);
    if (on) core.presence.typed(room, id, await botName(core, g, room), Date.now(), CTX_WORKING_TTL_S * SECOND_MS);
    else core.presence.sent(room, id);
  }

  private wake(id: string, ev: Envelope | null): boolean {
    const set = this.waiters.get(id);
    if (!set) return false;
    this.waiters.delete(id);
    for (const w of set) w(ev);
    return set.size > 0;
  }

  private push(g: CtxGrant, rd: CtxReader, ev: Envelope): boolean {
    const socks = this.host?.getWebSockets(CTX_WS_TAG_PREFIX + g.id) ?? [];
    if (!socks.length) return false;
    const frame: CtxTriggerFrame = { t: "ctx_trigger", packet: packetOf(rd, ev, false) };
    for (const ws of socks) sendFrame(ws, frame);
    return true;
  }

  /** 长轮询挂起: 有触发给那条消息, 超时或吊销给 null。 */
  wait(id: string, ms: number): Promise<Envelope | null> {
    return new Promise((resolve) => {
      let set = this.waiters.get(id);
      if (!set) this.waiters.set(id, (set = new Set()));
      const w: Waiter = (ev) => {
        clearTimeout(timer);
        resolve(ev);
      };
      const timer = setTimeout(() => {
        this.waiters.get(id)?.delete(w);
        resolve(null);
      }, ms);
      set.add(w);
    });
  }

  waiting(id: string): number {
    return this.waiters.get(id)?.size ?? 0;
  }

  /** 每天清理过期令牌: 逐把走吊销切点, 关联的一起收回。 */
  prune(now = Date.now()): Promise<number> {
    return pruneGrants(this.core(), now);
  }

  /** 吊销: 放掉长轮询, 关掉 WS。 */
  revoked(id: string): void {
    this.wake(id, null);
    for (const ws of this.host?.getWebSockets(CTX_WS_TAG_PREFIX + id) ?? []) {
      try {
        ws.close(CTX_REVOKED_CODE, ERR_CTX_TOKEN);
      } catch {
        // 已关闭
      }
    }
  }
}
