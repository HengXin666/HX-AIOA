import {
  BUNDLE_HEAD,
  CTX_BUDGET_CHARS,
  CTX_DEFAULT_MAX_CHARS,
  CTX_FULL_CHARS,
  CTX_RELAY_MODEL_Q,
  CTX_RELAY_MODEL_TOPICS,
  CTX_HEADER_CURSOR,
  CTX_Q,
  CtxNames,
  USER_SOURCE_PREFIX,
  applyCtxFilter,
  ctxClip,
  ctxFromEnvelope,
  dmPeers,
  renderCtx,
  type CtxFilter,
  type CtxFormat,
  type CtxGrant,
  type CtxMsg,
  type CtxRelayModel,
  type CtxRelayWin,
  type Envelope,
} from "@hx-aioa/protocol";
import type { Core } from "../core";
import { json } from "../http";
import { cardRefOk } from "../room-access";
import { groupOf } from "../store";
import { ctxCanSee } from "../perm";
import { reachHas, topicReachStrict, type TopicReach } from "./topic-scope";
import { CTX_MAX_CHARS_CAP, TEXT_PLAIN } from "./constants";
import { cardTurn } from "./turn-view";
export { packetPeers, turnPeerLines } from "./turn-view";

// topics: 副本说 relay_model=2, 认议题范围令牌的群尾巴页 (#1794 第四片)
export type CtxOut = { format: CtxFormat; maxChars: number; model?: boolean; topics?: boolean };
// 读副本按页增量 (#1794): 最新一页的窗口与页长, 议题页另给卡片前缀; 议题范围令牌的群尾巴另给它读得到的议题
export type CtxPageModel = { win: CtxRelayWin[]; limit: number; prefix?: string; topics?: number[] };
// 跨群读防泄漏 (#723): 这次读能读哪些群, 拦下的原因, 为哪些群的任务读
// until: 算任务群时一起算出的最早到期 (#1718), 回应头直接用; 指定了 --task 时没有
export type CtxGuard = { only: Set<string>; denied: Map<string, string>; tasks: string[]; until?: number };

export function outOf(url: URL): CtxOut {
  const n = Number.parseInt(url.searchParams.get(CTX_Q.maxChars) ?? "", 10);
  // 0 是全文 (#872), 正数截到它 (上限 CTX_MAX_CHARS_CAP), 不给或乱写按默认
  const maxChars = n === CTX_FULL_CHARS ? CTX_FULL_CHARS : Number.isFinite(n) && n > 0 ? Math.min(n, CTX_MAX_CHARS_CAP) : CTX_DEFAULT_MAX_CHARS;
  const format: CtxFormat = url.searchParams.get(CTX_Q.format) === "json" ? "json" : "text";
  const m = format === "json" ? url.searchParams.get(CTX_RELAY_MODEL_Q) : null;
  return { format, maxChars, ...(m === "1" ? { model: true } : m === CTX_RELAY_MODEL_TOPICS ? { model: true, topics: true } : {}) };
}

export function textRes(text: string, cursor?: number, status = 200): Response {
  const headers: Record<string, string> = { "Content-Type": TEXT_PLAIN };
  if (cursor !== undefined) headers[CTX_HEADER_CURSOR] = String(cursor);
  return new Response(text, { status, headers });
}

// 一次请求内的读者: 令牌, 过滤器, 群名与显示名缓存; 所有出口都经它归一并过滤
export class CtxReader {
  readonly names = new CtxNames();
  private readonly roomNames = new Map<string, string>();
  readonly filter: CtxFilter | null;
  // 议题范围 (#844, 切点 agent.topic.reach): 只读得到这些议题; 没经切点算的按最严
  readonly reach: TopicReach | null;

  constructor(
    readonly core: Core,
    readonly grant: CtxGrant,
    readonly guard?: CtxGuard,
    reach?: TopicReach | null,
  ) {
    this.filter = grant.filter ? core.ctx.store.filter(grant.uid, grant.filter) : null;
    this.reach = reach === undefined ? topicReachStrict(core, grant) : reach;
  }

  /** 只读议题 (不读群流) 时的那些议题; 否则 null。 */
  get topicsOnly(): number[] | null {
    return this.reach && !this.reach.stream ? [...this.reach.topics.keys()] : null;
  }

  sees(channel: string | undefined): boolean {
    return !!channel && ctxCanSee(this.core, this.grant, channel) && (!this.guard || this.guard.only.has(channel));
  }

  roomName(ch: string): string {
    let n = this.roomNames.get(ch);
    if (n === undefined) {
      const meta = this.core.chats.chat(ch);
      const pair = dmPeers(ch);
      const peer = pair ? (pair[0] === this.grant.uid ? pair[1] : pair[0]) : null;
      const u = peer ? this.core.users.get(peer) : null;
      n = meta?.title || (u ? u.display || u.name : ch);
      this.roomNames.set(ch, n);
    }
    return n;
  }

  private nameOf = (src: string): string | undefined => {
    const u = src.startsWith(USER_SOURCE_PREFIX) ? this.core.users.get(src.slice(USER_SOURCE_PREFIX.length)) : null;
    return u ? u.display || u.name : undefined;
  };

  private norm(ev: Envelope): CtxMsg | null {
    if (ev.deleted) return null;
    const m = ctxFromEnvelope(ev, { roomName: this.roomName(ev.channel ?? ""), nameOf: this.nameOf });
    return m && applyCtxFilter(m, this.filter);
  }

  /** 归一 + 过滤; 引用摘要与合并转发摘要按原消息再过一遍 (快照里只有显示名, 认不出账号)。 */
  async msg(ev: Envelope): Promise<CtxMsg | null> {
    if (this.reach && !reachHas(this.reach, ev)) return null;
    const out = this.norm(ev);
    const turn = out && !out.masked ? cardTurn(this.core, ev) : undefined; // 回合卡带回合状态 (#2350 P3)
    if (out && turn) out.turn = turn;
    if (!out || out.masked || !this.filter?.rules.length) return out;
    if (ev.reply) {
      const ref = await this.core.store.bySeq(ev.reply.seq);
      const r = ref ? this.norm(ref) : undefined;
      if (r === null) delete out.quote;
      else if (r && out.quote) out.quote = { seq: r.seq, from: r.from, name: r.name, text: r.text || r.attach?.summary || "" };
    }
    const refs = ev.kind === "event" ? ev.data.bundle?.refs : undefined;
    if (out.bundle && refs) {
      const kept = (await this.core.store.bySeqs(refs)).filter(cardRefOk(this.core, ev)).map((x) => this.norm(x)).filter((x): x is CtxMsg => !!x);
      out.bundle = { ...out.bundle, count: kept.length, head: kept.slice(0, BUNDLE_HEAD).map((x) => ({ from: x.from, name: x.name, text: x.text || x.attach?.summary || "" })) };
    }
    return out;
  }

  /** msg 给不给非 null: 引用与转发摘要只改内容不改有无, 同步路径 (触发判定) 不读库。 */
  shows(ev: Envelope): boolean {
    return !(this.reach && !reachHas(this.reach, ev)) && this.norm(ev) !== null;
  }

  /** 只留令牌看得到的群里的。 */
  async visible(evs: Envelope[]): Promise<CtxMsg[]> {
    return this.all(evs.filter((ev) => this.sees(groupOf(ev) ?? undefined)));
  }

  /** 已确认群可见时用: 只归一与过滤。 */
  async all(evs: Envelope[]): Promise<CtxMsg[]> {
    return (await Promise.all(evs.map((ev) => this.msg(ev)))).filter((m): m is CtxMsg => !!m);
  }

  /** 读副本按页增量 (#1794): 一段 envelope 按原顺序归一 (同 all), 窗口按 seq 记每条, 看不到的只记 seq。 */
  async windowOf(evs: Envelope[]): Promise<{ msgs: CtxMsg[]; win: CtxRelayWin[] }> {
    const ms = await Promise.all(evs.map((ev) => this.msg(ev)));
    const win = evs.map((ev, i) => (ms[i] ? { seq: ev.seq, m: ms[i]! } : { seq: ev.seq })).sort((a, b) => a.seq - b.seq);
    return { msgs: ms.filter((m): m is CtxMsg => !!m), win };
  }

  /** 一段消息: text 给渲染文本与续读头, json 给 CtxPage 加 extra; 副本要页模型时 (#1794) 另带 relay。 */
  page(msgs: CtxMsg[], out: CtxOut, extra: Record<string, unknown> = {}, model?: CtxPageModel): Response {
    const r = renderCtx(msgs, { maxChars: out.maxChars, names: this.names });
    // 副本要页模型但这一页给不了 (带 anchor 等, 议题范围令牌) 时照文本格式回, 副本照旧整份存 (#1794)
    if (out.format === "text" || (out.model && !model)) return textRes(r.text, r.cursor);
    const messages = r.shown.map((m) => (m.text ? { ...m, text: ctxClip(m.text, out.maxChars) } : m));
    const relay: CtxRelayModel | undefined = out.model && model
      ? { window: model.win, limit: model.limit, maxChars: out.maxChars, budget: CTX_BUDGET_CHARS, prefix: model.prefix ?? "", text: r.text, ...(r.cursor !== undefined ? { cursor: r.cursor } : {}), ...(model.topics ? { topics: model.topics } : {}), ...(this.filter?.rules.length ? {} : { snap: true as const }) }
      : undefined;
    return json({ ...extra, messages, ...(r.cursor !== undefined ? { cursor: r.cursor, omitted: r.omitted } : {}), ...(relay ? { relay } : {}) });
  }
}
