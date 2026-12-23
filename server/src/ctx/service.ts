import { CTX_BRIDGE_SLOTS, ctxQueueText, CLOUD_AGENT_SEND_MEDIA_MAX_BYTES, feedOfReply, feedText, type FeedData, CLOUD_AGENT_SEND_MEDIA_MAX_COUNT, CTX_BRIDGE_TIMEOUT_MS, CTX_CONTEXT_COUNT, CTX_MENTION_PREFIX, CTX_WORK_SHOW_MS, CTX_WORKING_TTL_S, MENTION_REASON, OVERVIEW_EXT_PREFIX, bridgeFailReason, ctxBridgeTurnOpen, ctxDisplay, ctxHearsMention, ctxMention, ctxScopeTopic, ctxSourceId, ctxTriggered, parseDispatch, sessionViaOf, type CtxGrant, type CtxTriggerFrame, type CtxTriggerPacket, type Envelope, type MentionDelivery, type MentionDeliveryState, type PresenceEntry, type FileRef, type MsgCardPart, type TurnStep, topicReleasedScene } from "@hx-aioa/protocol";
import { hopOf, senderUid } from "../bots";
import { legacyText } from "../legacy";
import type { Core } from "../core";
import { mediaOf } from "../files/store";
import { sendFrame } from "../sockets";
import { groupOf } from "../store";
import { CTX_HOP_MAX, CTX_RATE_PER_MIN, CTX_REVOKED_CODE, CTX_WS_TAG_PREFIX, ERR_CTX_TOKEN, SECOND_MS } from "./constants";
import { botName, mentionAllowed } from "./mention";
import { scopeText } from "./access";
import { chainOf } from "./read";
import { overviewForward, bridgeAdmit, dispatchMention, forwardMention, grantMode, pruneGrants, replyMention, sendSession, workMention, workspacesFor } from "./grant-points";
import { postAsGrant, postTurn } from "./send";
import { BRIDGE_KEEP_MS, CtxStore, type Bridge } from "./store";
import { say } from "../prompts/book";
import { forwardTopic } from "../topic/service";
import { CtxReader } from "./view";
import { TURN_KEY, attachedFiles, dropSelfMention, flowMark, ownSessions, postInTurn, titleOf, routeSupplements, supplementText } from "./supplement";
export { attachedFiles, dropSelfMention, ownSessions } from "./supplement";
import { flowSettled } from "../workflow/flow-run";
import { packetContext } from "../topic/service";
import { topicReach } from "./topic-scope";
import { StreamHub } from "./stream";
import { OpSending, opFail, opOf, type OpExtra } from "./op-state";
import type { RotateSwitch } from "../cloud-agent/rotate";

export type WsHost = Pick<DurableObjectState, "acceptWebSocket" | "getWebSockets">;
type Waiter = (ev: Envelope | null) => void;

const MINUTE_MS = 60_000;
const FORWARD_PROMPT = "agent-mention-forward";
// 范围令牌每群一个对话 (#723), 标题 "<名称> · <群名>"
const SESSION_TITLE_SEP = " · ";

/** 这条消息触发这把令牌吗: 结构化 @ 了它, 不是它自己 (同一颁发者的机器人之间可以显式 @ 交接), 机器人接力没超深度, 发送者在 mention 允许内, 群可见且没被过滤掉。 */
export function fires(rd: CtxReader, ev: Envelope): boolean {
  const g = rd.grant;
  if (ev.deleted || !ctxHearsMention(g)) return false;
  if (!ctxTriggered(ev, g.id)) return false;
  const core = rd.core;
  if (hopOf(ev) > CTX_HOP_MAX) return false;
  if (!mentionAllowed(core, g, ev)) return false;
  return rd.sees(groupOf(ev) ?? undefined) && rd.msg(ev) !== null;
}

/** 触发包: 触发消息 + 引用链 + 前文 30 条 (切点 agent.context.compose: 在议题里是议题卡与议题内的, #830), 显示名整包一致。 */
export async function packetOf(rd: CtxReader, ev: Envelope, gap: boolean): Promise<CtxTriggerPacket> {
  const room = groupOf(ev) ?? "";
  const d = (list: ReturnType<CtxReader["all"]>) => ctxDisplay(list, rd.names);
  const trigger = d(rd.all([ev]))[0]!;
  const c = await packetContext(rd.core, rd.grant, ev, room, CTX_CONTEXT_COUNT);
  return { trigger, chain: d(chainOf(rd, ev, room)), context: d(rd.all(c.context)), cursor: ev.seq, ...(gap ? { gap } : {}), ...(c.topic ? { topic: c.topic } : {}), ...(c.repo ? { repo: c.repo } : {}) };
}

// 外接令牌的运行态: 令牌表, 长轮询等待者 (内存), 休眠 WS 按 tag 找; 只有 @ 到 ctx:<id> 的消息才会碰这里
export class CtxService {
  readonly store: CtxStore;
  // 全局消息流 (#1033 片1): 每条落库的消息都过它, 不只 @ 到的
  readonly stream: StreamHub;
  private readonly waiters = new Map<string, Set<Waiter>>();
  private readonly rate = new Map<string, { minute: number; count: number }>();
  // 桥接 Agent 的工作状态 (#681): 群 -> 在线状态条目, 只在内存; gen 防旧的重算盖掉新的, warmed 表示 DO 起来后已按表重建
  private readonly works = new Map<string, PresenceEntry[]>();
  private readonly workGen = new Map<string, number>();
  private warmed = false;
  // 桥接调度 (#723): 每把令牌判坑位串行, 放行排队同时只跑一个
  private readonly gates = new Map<string, Promise<unknown>>();
  private readonly pumping = new Set<string>();
  private readonly pumpAgain = new Set<string>();
  // 正在发给网关的桥接转发 (#1053): 换 IP 时推 op_state switching
  private readonly sending = new OpSending();

  constructor(sql: SqlStorage, readonly host: WsHost | null, private readonly core: () => Core) {
    this.store = new CtxStore(sql);
    this.stream = new StreamHub(core, host);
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

  /** 落库后调用: 只看 mentions 里的 ctx:<id>, 其余消息直接返回; 正文是 "做 #N" 的先过派活切点 (#612 P11), 没人接再照普通 @ 送达。工作流的 @ (带 flow 标记, #819) 由工作流记下等待后以 flow 为真再调。 */
  onSaved(ev: Envelope, flow = false): void {
    if (!flow) this.stream.onSaved(ev);
    if (flowMark(ev) && !flow) return;
    const ids = new Set((ev.mentions ?? []).filter((m) => m.startsWith(CTX_MENTION_PREFIX)).map((m) => m.slice(CTX_MENTION_PREFIX.length)));
    const cmd = ids.size && !ev.deleted ? parseDispatch(legacyText(ev)) : null;
    for (const id of ids) {
      const g = this.store.grant(id);
      if (!g || g.expires <= Date.now() || !this.core().users.get(g.uid)) continue;
      // 议题范围 (#844) 先经切点 agent.topic.reach 定读得到哪些议题, 别的照旧同步判
      if (ctxScopeTopic(g.scope) === undefined) this.hear(new CtxReader(this.core(), g), ev, cmd);
      else void topicReach(this.core(), g).then((r) => this.hear(new CtxReader(this.core(), g, undefined, r), ev, cmd));
    }
    // 引用一条 @ 它 (或它回复) 的消息算补充 (#778, 切点 agent.mention.supplement), 也转给它
    void routeSupplements(this.core(), ev, ids, (rd) => this.route(rd, ev, true));
  }

  /** 一把令牌听这条消息: 派活只认人说的 (机器人接力 hop > 0 的不算), 免得 Agent 之间互相派活; 否则触发了就送。 */
  private hear(rd: CtxReader, ev: Envelope, cmd: ReturnType<typeof parseDispatch>): void {
    const hit = fires(rd, ev);
    if (cmd && !hopOf(ev) && ctxTriggered(ev, rd.grant.id) && rd.sees(groupOf(ev) ?? undefined)) void this.dispatchOr(rd, ev, cmd, hit);
    else if (hit) void this.route(rd, ev);
  }

  /** 送给它: 先过桥接切点 (#672), 网关接入的经网关转过去; 没人接再照 listen 送达。 */
  private async route(rd: CtxReader, ev: Envelope, supplement = false): Promise<void> {
    const core = this.core();
    let handled = false;
    try {
      const files = attachedFiles(core, ev);
      handled = (await forwardMention(core, { grant: rd.grant, channel: groupOf(ev) ?? "", seq: ev.seq, by: senderUid(core, ev) ?? "", text: supplement ? supplementText(core, ev) : legacyText(ev), ...(files.length ? { files } : {}), ...(flowMark(ev)?.fresh ? { fresh: true } : {}) })).handled;
    } catch (e) {
      console.error("桥接转发出错:", e);
    }
    if (!handled) this.deliver(rd, ev);
  }

  /** 切点 agent.mention.forward 的 core: 接了网关账号就以接入人身份发过去, 正文写明谁在哪个群 @ 它 (提示词 agent-mention-forward), 图片附件随 media 带上; 发不出去记失败。先过调度 agent.bridge.admit (#723), 不放行就排队; 范围令牌每群一个对话。 */
  async forward(x: { grant: CtxGrant; channel: string; seq: number; by: string; text: string; files?: FileRef[]; fresh?: boolean }): Promise<{ handled: boolean; messageId?: string }> {
    const { grant: g, grant: { target: t } } = x;
    if (!t) return { handled: false };
    const core = this.core();
    const own = ownSessions(g);
    const row: Bridge = { gid: g.id, seq: x.seq, room: x.channel, gateway: t.gateway, mid: "", state: "forwarded", reason: "", at: Date.now(), done: 0 };
    const was = this.store.bridgeOf(g.id, x.seq)?.state;
    // 判坑位到占坑之间不让同一把令牌的别的转发插进来, 免得同时放过第 4 个
    const admit = await this.serial(g.id, async () => {
      const queue = [...new Set(this.store.queued(g.id).map((b) => b.room))];
      const ok = (await bridgeAdmit(core, { grant: g, channel: x.channel, busy: this.store.busyRooms(g.id, row.at), queue, slots: own || g.scope.kind === "room" ? CTX_BRIDGE_SLOTS : 1 })).admit;
      this.store.bridge({ ...row, state: ok ? "forwarded" : "queued", at: ok || was !== "queued" ? row.at : (this.store.bridgeOf(g.id, x.seq)?.at ?? row.at) });
      return ok;
    });
    if (!admit) {
      await this.requeue(g);
      return { handled: true };
    }
    const u = core.users.get(x.by);
    const name = await botName(core, g, x.channel);
    const { media, marks } = await mediaOf(core.files, x.files ?? []);
    // 结构化 @ (mentions) 里除了它还有别人, 正文原样转 (谁 @ 了谁它要看得到)
    const others = (core.store.bySeq(x.seq)?.mentions ?? []).some((m) => m !== ctxMention(g.id));
    const said = dropSelfMention(x.text, name, others);
    const body = [said, ...marks.filter((m) => !said.includes(m))].join("\n");
    // 范围令牌接了账号: 每群一个对话, 第一次在同一账号下新开 (标题带群名); 否则进接入时的对话。工作区与范围两段只在新开对话 (初始化) 时带, 不铸绑定 (#854): 之后 Agent 随时 hxaioa workspaces 查
    const s = own ? this.store.session(g.id, x.channel) : null;
    // fresh (#819 工作流 "新开对话"): 接了账号时只给账号, 网关新开一个对话做这一回合, 不记成接入的对话
    const to = own ? { accountId: t.accountId!, ...(s ? { projectId: s.projectId } : {}) } : x.fresh && t.accountId ? { accountId: t.accountId } : { ...(t.accountId ? { accountId: t.accountId } : {}), ...(t.projectId ? { projectId: t.projectId } : {}) };
    const init = !!to.accountId && !to.projectId;
    const [ws, scope] = init ? [await workspacesFor(core, { grant: g, channel: x.channel }), g.scope.kind === "room" ? "" : scopeText(core, g.scope)] : ["", ""];
    const room = core.chats.chat(x.channel)?.title || x.channel;
    // 桥接转发只传信息, 不注入提示词 (#875, AGENTS.md 4.9): 议题只给一行 "在议题 #N「标题」里", 议题怎么用在初始化 (agent-init) 说
    // 结议题后回到群里的 (#881): 新开对话时说明它现在在群里, 跟着这句 @ 一起送 (送达只认群里 @)
    const scene = init && g.released && g.scope.kind === "room" && g.scope.topic === undefined ? topicReleasedScene(room, x.channel, g.released.topic) : "";
    const text = say(core.prompts, FORWARD_PROMPT, { from: u ? u.display || u.name : x.by, room, text: body, name, workspaces: ws, roomId: x.channel, scope, scene, topic: forwardTopic(core, x.seq) });
    const off = this.sending.add({ g, b: row, gateway: t.gateway, ...(to.accountId ? { accountId: to.accountId } : {}) });
    try {
      const out = await sendSession(core, { uid: g.uid, gateway: t.gateway, agentId: t.agentId, ...to, title: own ? `${g.name}${SESSION_TITLE_SEP}${room}` : g.name, text, ...(media.length ? { media } : {}) });
      if (init && out.projectId && (!x.fresh || own)) this.store.opened(g, own ? x.channel : null, { accountId: out.accountId ?? to.accountId!, projectId: out.projectId });
      this.store.bridge({ ...row, mid: out.messageId ?? "" });
      this.stream.op(opOf(g, row, "forwarded"));
      // 排过队的: 回合卡上的 "排队中" 换回工作中
      if (was === "queued") await replyMention(core, { grant: g, channel: x.channel, seq: x.seq, ok: true, step: { op: "live", text: "" } }).catch(() => undefined);
      return { handled: true, ...(out.messageId ? { messageId: out.messageId } : {}) };
    } catch (e) {
      console.warn("桥接转发失败:", e);
      this.store.bridge({ ...row, state: "failed", reason: bridgeFailReason("sendFail", e instanceof Error ? e.message : String(e)), done: Date.now() });
      this.stream.op(opOf(g, row, "failed", opFail(e)));
      void this.pump(g.id);
      await flowSettled(this.core(), row, "error");
      return { handled: true };
    } finally {
      off();
      await this.rework(x.channel);
    }
  }

  /** 换完 IP 等新出口时 (#1053, 云 Agent 插件经 CloudAgentService.switching 通知): 这个账号上正在发的桥接各推一帧 switching。 */
  switching(uid: string, x: Parameters<RotateSwitch>[0]): void {
    for (const s of this.sending.of(uid, x.gateway, x.accountId)) this.stream.op(opOf(s.g, s.b, "switching", { retryAt: x.retryAt, rotations: x.rotations }));
  }

  /** 坑位空出来 (#723): 先来先到把排头的群转出去 (那个群排着的几条按顺序, 第一条开回合, 其余并进去), 直到坑满或队空, 再重排位次; 同一把令牌同时只跑一个。 */
  async pump(gid: string): Promise<void> {
    if (this.pumping.has(gid)) {
      this.pumpAgain.add(gid);
      return;
    }
    this.pumping.add(gid);
    try {
      for (;;) {
        this.pumpAgain.delete(gid);
        const g = this.store.grant(gid);
        const q = this.store.queued(gid);
        if (!g || !q.length) break;
        const head = q.filter((b) => b.room === q[0]!.room);
        for (const b of head) await this.resend(g, b);
        if (this.store.bridgeOf(gid, head[0]!.seq)?.state === "queued" && !this.pumpAgain.has(gid)) break;
      }
      const g = this.store.grant(gid);
      if (g) await this.requeue(g);
    } catch (e) {
      console.warn("桥接排队放行出错:", e);
    } finally {
      this.pumping.delete(gid);
    }
  }

  // 排着的那条按原消息重走转发切点; 令牌结束或原消息没了就落定失败
  private async resend(g: CtxGrant, b: Bridge): Promise<void> {
    const core = this.core();
    const ev = core.store.bySeq(b.seq);
    if (g.expires <= Date.now() || !ev || ev.deleted) {
      this.store.bridge({ ...b, state: "failed", reason: MENTION_REASON.gone, done: Date.now() });
      this.stream.op(opOf(g, b, "failed", { reason: "gone" }));
      await this.rework(b.room);
      await flowSettled(this.core(), b, "error");
      return;
    }
    const files = attachedFiles(core, ev);
    await forwardMention(core, { grant: g, channel: b.room, seq: b.seq, by: senderUid(core, ev) ?? "", text: legacyText(ev), ...(files.length ? { files } : {}), ...(flowMark(ev)?.fresh ? { fresh: true } : {}) });
  }

  /** 排队位次 (#723): 按群先来先到排第几, 变了才写进转发记录并改回合卡 (还没卡时开张) 与状态行。 */
  private async requeue(g: CtxGrant): Promise<void> {
    const q = this.store.queued(g.id);
    const rooms = [...new Set(q.map((b) => b.room))];
    for (const b of q) {
      const live = ctxQueueText(rooms.indexOf(b.room) + 1);
      if (b.live === live) continue;
      this.store.bridgeDoing(b, live);
      await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "live", text: live } }).catch((e: unknown) => console.warn("排队回合卡失败:", e));
      await this.rework(b.room);
    }
  }

  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const out = (this.gates.get(key) ?? Promise.resolve()).then(fn, fn);
    this.gates.set(key, out.catch(() => undefined));
    return out;
  }

  /** 网关回调: replyTo 对上一次桥接转发就经切点 agent.mention.reply 发回原群, 返回 true (不再归档); 对不上返回 false。回调只说明第一条回复写完 (#681), 成功时进盯梢 (watching), 回合卡 (#687) 以首段的部件开张, 工作中继续到 bridgeEnd; ok 为假时 err 是出错原因。 */
  // opt (#1055): acked 是网关 run.started 已推过 delivered, 首条回复不再推; fail 是 run.failed 经切点算好的原因
  async bridged(gateway: string, mid: string, parts: MsgCardPart[], ok: boolean, err = "", opt: { acked?: boolean; fail?: OpExtra } = {}): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g) return false;
    // 令牌已结束: 不再以它的身份发, 回合直接落定
    if (g.expires <= Date.now()) {
      this.store.bridgeDone(b, "replied", "");
      this.stream.op(opOf(g, b, "failed", { reason: "gone" }));
      await this.rework(b.room);
      await flowSettled(this.core(), b, "error");
      return true;
    }
    this.store.bridgeDone(b, ok ? "watching" : "failed", ok ? "" : bridgeFailReason("replyFail", err));
    if (!ok || !opt.acked) this.stream.op(opOf(g, b, ok ? "delivered" : "failed", ok ? { via: "reply" } : (opt.fail ?? opFail(err))));
    try {
      // 首段没发出去就不盯 (免得群里只见后续不见开头)
      const lost = !(await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok, step: { op: "append", parts }, ...(ok ? {} : { text: err }) })).posted && ok;
      if (lost) this.store.bridgeEnd(b);
      // 出错: 回调前因动态开张的回合卡 (#712) 落定成出错, 没有卡什么也不发
      if (!ok) await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "settle", state: "error" } });
      // 首段没发出或出错, 这一回合就此落定 (工作流 #819 跟着推进)
      if (lost || !ok) await flowSettled(this.core(), b, "error");
    } finally {
      await this.rework(b.room);
      void this.pump(g.id);
    }
    return true;
  }

  /** 盯梢改回合卡 (#681 #687): 后续回复接在后面, 或首段的附件存好后换掉占位; 同首段走切点 agent.mention.reply; 回合已不在盯梢或令牌结束返回 false。 */
  async bridgeMore(gateway: string, mid: string, step: TurnStep): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g || b.state !== "watching" || g.expires <= Date.now()) return false;
    try {
      if (!(await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step })).posted && step.op === "append") console.warn("桥接后续回复没发出去:", b.gid, b.seq);
      if (step.op === "append") this.store.bridgeSeen(b);
    } finally {
      await this.rework(b.room);
    }
    return true;
  }

  /** 回合还开着 (#712, 等回调或盯梢中, 没过时限) 且令牌没结束: 转发后看动态的 pre 盯梢每轮先问它。 */
  bridgeOpen(gateway: string, mid: string, now = Date.now()): boolean {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    return !!b && !!g && g.expires > now && ctxBridgeTurnOpen(b, now);
  }

  /** 还在等回调却过了时限 (#712): 回合卡 (已因动态开张的) 要写出错。 */
  bridgeStale(gateway: string, mid: string, now = Date.now()): boolean {
    const b = this.store.bridgeByMid(gateway, mid);
    return !!b && b.state === "forwarded" && !ctxBridgeTurnOpen(b, now);
  }

  /** 上游此刻在做什么 (#712): 记进转发记录 (进在线状态的 work.live), 经切点 agent.mention.reply 以 live 一步写到回合卡 (还没卡时开张); 回合不开着返回 false。 */
  async bridgeDoing(gateway: string, mid: string, live: string): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g || g.expires <= Date.now() || !ctxBridgeTurnOpen(b, Date.now())) return false;
    if ((b.live ?? "") === live) return true;
    this.store.bridgeDoing(b, live);
    try {
      await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "live", text: live } });
    } finally {
      await this.rework(b.room);
    }
    return true;
  }

  /** 网关说会话还在跑 (#790): 等回调的截止从 now 再算 (已判出错的重开), 动态写它在做什么, 状态行仍是工作中不翻超时; 令牌结束或回合已不在等回调返回 false。 */
  async bridgeAlive(gateway: string, mid: string, live: string, now = Date.now()): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g || g.expires <= now || (b.state !== "forwarded" && b.state !== "failed")) return false;
    this.store.bridgeAlive(b, now);
    if (!live || (b.live ?? "") === live || !(await this.bridgeDoing(gateway, mid, live))) await this.rework(b.room);
    return true;
  }

  /** 这一回合还在盯梢且令牌没结束: 盯梢每轮先问它, 否则就停。 */
  bridgeLive(gateway: string, mid: string): boolean {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    return !!b && !!g && b.state === "watching" && g.expires > Date.now();
  }

  /** 盯梢停了 (下一条用户消息, 30 分钟没新回复, 取不到): 回合卡定稿 (state), 回合落定, 状态行里它消失。 */
  async bridgeEnd(gateway: string, mid: string, state: "done" | "error" = "done", fail?: OpExtra): Promise<void> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b) return;
    // 定稿只改已有的卡, 令牌结束了也改, 免得卡一直写着工作中
    if (g) await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "settle", state } }).catch((e: unknown) => console.warn("回合卡定稿失败:", e));
    // 只在回合还开着时推落定, 重复的 bridgeEnd 不再推; 回调前就出错是超时没等到回调
    if (g && (b.state === "forwarded" || b.state === "watching")) this.stream.op(opOf(g, b, state === "done" ? "done" : "failed", state === "done" ? {} : (fail ?? { reason: b.state === "forwarded" ? "timeout" : "network" })));
    this.store.bridgeEnd(b);
    await this.rework(b.room);
    void this.pump(b.gid);
    await flowSettled(this.core(), b, state);
  }

  /** 在线状态推帧时取本群桥接 Agent 的工作状态条目 (#681); DO 刚起来第一次取时按表重建, 重建完再推。 */
  workEntries(room: string): PresenceEntry[] {
    this.warm();
    return this.works.get(room) ?? [];
  }

  workRooms(): string[] {
    this.warm();
    return [...this.works.keys()];
  }

  private warm(now = Date.now()): void {
    if (this.warmed) return;
    this.warmed = true;
    for (const room of this.store.bridgeRooms(now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, now - CTX_WORK_SHOW_MS)) void this.refreshWork(room, now).catch((e: unknown) => console.warn("桥接工作状态重建失败:", e));
    // 重启时坑位可能已因超时空出来
    for (const gid of this.store.queuedGrants()) void this.pump(gid);
  }

  // 状态显示出错不影响转发与回发本身
  private async rework(room: string): Promise<void> {
    await this.refreshWork(room).catch((e: unknown) => console.warn("桥接工作状态重算失败:", e));
  }

  /** 按转发记录经切点 agent.mention.work 重算本群桥接 Agent 的状态, 推一帧在线状态; 令牌没了的不显示。 */
  async refreshWork(room: string, now = Date.now()): Promise<void> {
    this.warm(now);
    const gen = (this.workGen.get(room) ?? 0) + 1;
    this.workGen.set(room, gen);
    const core = this.core();
    const by = new Map<string, Bridge[]>();
    for (const r of this.store.bridgeRoom(room, now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, now - CTX_WORK_SHOW_MS)) by.set(r.gid, [...(by.get(r.gid) ?? []), r]);
    const out: PresenceEntry[] = [];
    for (const [gid, rows] of by) {
      const g = this.store.grant(gid);
      if (!g || g.expires <= now) continue;
      const w = await workMention(core, { grant: g, channel: room, rows, now });
      if (w.work) out.push({ id: ctxSourceId(gid), name: await botName(core, g, room), ...(w.until ? { until: w.until } : {}), work: w.work });
    }
    if (this.workGen.get(room) !== gen) return;
    if (out.length) this.works.set(room, out);
    else this.works.delete(room);
    core.presence.touch(room, now);
  }

  /** 切点 agent.mention.reply 的 core (#687): 以它的身份在原群改这一回合的卡 (去重键 bridge:<seq>, 第一张引用那条 @), 卡头标题是起回合那条 @ 的正文, 同一任务的补充与在跑时再 @ 并进原卡 (#805 #827); 出错不往群里发 (状态行已写原因)。 */
  async reply(x: { grant: CtxGrant; channel: string; seq: number; ok: boolean; step: TurnStep; text?: string }): Promise<{ posted: boolean }> {
    if (!x.ok) return { posted: false };
    const core = this.core();
    const title = (seq: number) => titleOf(core.store.bySeq(seq));
    // 正文里整段或一个代码块是信息流 JSON (#705): 从卡里拆出来另发一条信息流消息 (信息流群按卡片画, 普通群是摘要), 卡里留其余正文; 这个 Agent 关了 "回复按信息流展示" (#710) 就按原文
    const feeds: FeedData[] = [];
    const step: TurnStep = x.step.op !== "append" || x.grant.feed === false ? x.step : { op: "append", parts: x.step.parts.flatMap((p): MsgCardPart[] => {
      const split = p.type === "markdown" ? feedOfReply(p.text) : null;
      if (!split) return [p];
      feeds.push(split.feed);
      return split.rest.trim() ? [{ ...p, text: split.rest } as MsgCardPart] : [];
    }) };
    let posted = step.op !== "append" || step.parts.length > 0 ? await postInTurn(core, x.grant, x.channel, x.seq, title, TURN_KEY, step) : false;
    for (const feed of feeds) if (await postAsGrant(core, x.grant, x.channel, feedText(feed), feed, posted ? undefined : x.seq)) posted = true;
    return { posted };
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
    if (!handled && hit) await this.route(rd, ev);
  }

  /** 切点 agent.mention.status 的 core (#661): 令牌没了, 没接入, 不收 @ (只读或只接主人对话), 不收这人的 @, 没触发 (看不到或被过滤) 是失败; 送达记录到了这条是已送达, 否则等它来取。 */
  async status(x: { id: string; channel: string; seq: number }): Promise<MentionDelivery> {
    const core = this.core();
    const g = this.store.grant(x.id);
    const name = g ? await botName(core, g, x.channel) : endedName(core, x.id, x.channel, x.seq);
    const out = (state: MentionDeliveryState, reason?: string): MentionDelivery => ({ id: ctxMention(x.id), name, state, ...(reason ? { reason } : {}) });
    const ev = core.store.bySeq(x.seq);
    if (!g || g.expires <= Date.now() || !core.users.get(g.uid)) return out("failed", MENTION_REASON.gone);
    if (!g.joined) return out("failed", MENTION_REASON.pending);
    if ((await grantMode(core, g)).mode === "readonly") return out("failed", sessionViaOf(g.product) === "manual" ? MENTION_REASON.owner : MENTION_REASON.readonly);
    if (!ev || !mentionAllowed(core, g, ev)) return out("failed", MENTION_REASON.denied);
    // 查的是人发的消息 (接力深度 0), 余下同 fires: 结构化 @ 了它, 看得到这个群, 没被过滤掉
    const rd = new CtxReader(core, g, undefined, await topicReach(core, g));
    if (!ev.deleted && rd.topicsOnly && !rd.msg(ev) && rd.sees(groupOf(ev) ?? undefined)) return out("failed", MENTION_REASON.topic);
    if (ev.deleted || !ctxTriggered(ev, g.id) || !rd.sees(groupOf(ev) ?? undefined) || rd.msg(ev) === null) return out("failed", MENTION_REASON.missed);
    if (g.target) {
      const b = this.store.bridgeOf(g.id, x.seq);
      // 转发记录一周后清掉 (#1043): 更早的 @ 回合早已结束, 不再当转发中让两端一直问
      if (!b && ev.ts < Date.now() - BRIDGE_KEEP_MS) return out("delivered");
      if (b?.state === "forwarded" && !ctxBridgeTurnOpen(b, Date.now())) return out("failed", MENTION_REASON.timeout);
      if (b?.state === "queued") return out("forwarded", b.live ? `${b.live}, ${MENTION_REASON.queued}` : MENTION_REASON.queued);
      // 盯梢中首段已发回, 就是已回复
      const st = b?.state === "watching" ? "replied" : b?.state;
      return !st ? out("forwarded", MENTION_REASON.forwarding) : st === "failed" ? out("failed", b!.reason) : out(st, st === "forwarded" && b!.done ? MENTION_REASON.still : MENTION_REASON[st]);
    }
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
    const name = await botName(core, g, room);
    if (on) core.presence.typed(room, id, name, Date.now(), CTX_WORKING_TTL_S * SECOND_MS);
    else core.presence.sent(room, id);
    // Bot 工作面板 (#1115 P3): 顺带推给能直连的总览源, 不等它, 失败不影响处理中标记
    void overviewForward(core, { events: [{ id: `${OVERVIEW_EXT_PREFIX}ctx:${g.id}`, label: name, space: new CtxReader(core, g).roomName(room), state: on ? "working" : "idle", at: new Date().toISOString() }] }).catch(() => undefined);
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
    void packetOf(rd, ev, false).then((packet) => socks.forEach((ws) => sendFrame(ws, { t: "ctx_trigger", packet } satisfies CtxTriggerFrame)));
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

  /** 吊销: 放掉长轮询, 关掉 WS; 它在哪些群有工作状态就重算, 状态行里不再有它。 */
  revoked(id: string): void {
    this.wake(id, null);
    this.stream.revoked(id);
    for (const [room, list] of this.works) if (list.some((e) => e.id === ctxSourceId(id))) void this.rework(room);
    for (const ws of this.host?.getWebSockets(CTX_WS_TAG_PREFIX + id) ?? []) {
      try {
        ws.close(CTX_REVOKED_CODE, ERR_CTX_TOKEN);
      } catch {
        // 已关闭
      }
    }
  }
}

// 令牌结束后 @ 投递状态行的名字 (#671): 令牌记录已删, 从本群这个 Agent 留下的发言 (报到 "已接入", 回帖) 的来源名取; 先看最新一段, 再看这条 @ 之前一段; 取不到给空, 两端显示 "已结束的 Agent" (协议 mentionName)
const ENDED_NAME_SCAN = 300;
function endedName(core: Core, id: string, channel: string, seq: number): string {
  const src = ctxSourceId(id);
  for (const before of [Number.MAX_SAFE_INTEGER, seq]) {
    const evs = core.store.groupBefore(channel, before, ENDED_NAME_SCAN);
    for (let i = evs.length - 1; i >= 0; i--) {
      const s = evs[i]!.source;
      if (s?.id === src && s.name && s.name !== id) return s.name;
    }
  }
  return "";
}
