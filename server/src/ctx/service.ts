import { AGENT_INIT_VERSION, AGENT_LOCAL_GUARD, agentGuardLine, CTX_BRIDGE_SLOTS, bridgeLastAt, ctxQueueText, CLOUD_AGENT_SEND_MEDIA_MAX_BYTES, feedOfReply, feedText, type FeedData, type TurnLiveRun, CLOUD_AGENT_SEND_MEDIA_MAX_COUNT, CTX_BRIDGE_TIMEOUT_MS, CTX_CONTEXT_COUNT, CTX_MENTION_PREFIX, CTX_WORK_SHOW_MS, CTX_WORKING_TTL_S, MENTION_REASON, OVERVIEW_EXT_PREFIX, bridgeFailReason, gatewayHopOf, quotaErrorLike, ctxBridgeTurnOpen, ctxDisplay, ctxHearsMention, ctxMention, ctxScopeTopic, ctxSourceId, ctxTriggered, parseDispatch, type CtxGrant, type CtxTriggerPacket, type Envelope, type MentionDelivery, type PresenceEntry, type FileRef, type MsgCardPart, type TurnStep, type TurnSettleCause, topicReleasedScene } from "@hx-aioa/protocol";
import { deltaLead, initLead, keyOf, noteInited, sentKey, withInit } from "./bridge-init";
import { markTold, toldFacts } from "./forward-told";
import { assertAnchored, offAnchorReason } from "./bridge-anchor";
import { relinkLost } from "./relink";
import { hopOf, senderUid } from "../bots";
import { eventText } from "../event-text";
import type { Core } from "../core";
import { handoffRetire } from "./handoff-vps";
import { mediaOf } from "../files/store";
import { groupOf } from "../store";
import { CTX_HOP_MAX, CTX_RATE_PER_MIN, SECOND_MS } from "./constants";
import { hopNote } from "./hub-hop";
import { botName, mentionAllowed } from "./mention";
import { scopeText } from "./access";
import { chainOf } from "./read";
import { overviewForward, bridgeAdmit, dispatchMention, forwardMention, pruneGrants, replyMention, sendSession, workMention, workspacesFor } from "./grant-points";
import { postAsGrant, postTurn } from "./send";
import { CtxStore, type Bridge } from "./store";
import { bridgeUnsure, syncBridge } from "./bridge-sync";
import { workFacts, workRows } from "./bridge-mem";
import { agentBook, say } from "../prompts/book";
import { packetContext, turnTopic } from "../topic/service";
import { CtxReader, packetPeers, turnPeerLines } from "./view";
import { heard } from "./trigger-fire";
import { TURN_KEY, attachedFiles, dropSelfMention, flowMark, ownSessions, postInTurn, titleOf, routeSupplements, supplementText } from "./supplement";
export { attachedFiles, dropSelfMention, ownSessions } from "./supplement";
import { answerHop, isReceipt, turnSettled } from "./receipt";
import { markQuotaOut } from "./quota-out";
import { followTopic, topicReach } from "./topic-scope";
import { StreamHub } from "./stream-hub";
import { holdNudge, nudgeOf } from "./nudge";
import { listenDeliver, listenTag } from "./listen";
import { ctxStatus, pushMention } from "./mention-status";
import { OpSending, opFail, opOf, type OpExtra } from "./op-state";
import type { RotateSwitch } from "../cloud-agent/rotate";
export type { WsHost } from "../bus/hub-bus";
import type { WsHost } from "../bus/hub-bus";
import { ReadLog } from "./read-log";

const MINUTE_MS = 60_000;
const FORWARD_PROMPT = "agent-mention-forward";
const SESSION_TITLE_SEP = " · "; // 范围令牌每群一个对话 (#723), 标题 "<名称> · <群名>"
export const hopLimit = (ev: Envelope): { hop: number; max: number } => ({ hop: hopOf(ev), max: CTX_HOP_MAX }); // 接力深度与上限 (#321): firesCore 断链与 trigger-fire.ts 交切点 ctx.hop.overflow (#2425) 同一个

/** 切点 agent.trigger.fire 的 core (调用方经 trigger-fire.ts triggerFires): 结构化 @ 了它, 不是它自己 (同一颁发者的机器人之间可以显式 @ 交接), 机器人接力没超深度, 发送者在 mention 允许内, 群可见且没被过滤掉。 */
export function firesCore(rd: CtxReader, ev: Envelope): boolean {
  const g = rd.grant;
  if (ev.deleted || !ctxHearsMention(g)) return false;
  if (!ctxTriggered(ev, g.id)) return false;
  const h = hopLimit(ev);
  if (h.hop > h.max) return hopNote(rd.core, ev, ctxMention(g.id)); // 超限不触发, 记一条交对账判 over_rounds (#2421); 升级与议题提示在 trigger-fire.ts 交 ctx.hop.overflow (#2425)
  return mentionAllowed(rd.core, g, ev) && rd.sees(groupOf(ev) ?? undefined) && rd.shows(ev);
}

/** 触发包: 触发消息 + 引用链 + 前文 30 条 (切点 agent.context.compose: 在议题里是议题卡与议题内的, #830), 显示名整包一致; 本地令牌带护栏一句 (#2492, 不许部署, 保护路径)。 */
export async function packetOf(rd: CtxReader, ev: Envelope, gap: boolean): Promise<CtxTriggerPacket> {
  const room = groupOf(ev) ?? "";
  const d = (list: Awaited<ReturnType<CtxReader["all"]>>) => ctxDisplay(list, rd.names);
  const trigger = d(await rd.all([ev]))[0]!;
  const c = await packetContext(rd.core, rd.grant, ev, room, CTX_CONTEXT_COUNT);
  return { trigger, chain: d(await chainOf(rd, ev, room)), context: d(await rd.all(c.context)), cursor: ev.seq, ...(gap ? { gap } : {}), ...(c.topic ? { topic: c.topic } : {}), ...(c.repo ? { repo: c.repo } : {}), ...(c.shared ? { shared: c.shared } : {}), ...(rd.grant.kind === "local" ? { guard: agentGuardLine(AGENT_LOCAL_GUARD) } : {}), ...(await packetPeers(rd.core, ev, rd.grant.id)) };
}

// 外接令牌的运行态: 令牌表, 长轮询等待者 (内存), 休眠 WS 按 tag 找; 只有 @ 到 ctx:<id> 的消息才会碰这里
export class CtxService {
  readonly store: CtxStore;
  // 全局消息流 (#1033 片1): 每条落库的消息都过它, 不只 @ 到的
  readonly stream: StreamHub;
  readonly readLog = new ReadLog(() => this.core()); // 跨群读记录存 VPS (#1971)
  private readonly rate = new Map<string, { minute: number; count: number }>();
  // 桥接 Agent 的工作状态 (#681): 群 -> 在线状态条目, 只在内存; gen 防旧的重算盖掉新的, warmed 表示 DO 起来后已按表重建
  private readonly works = new Map<string, PresenceEntry[]>();
  private readonly workGen = new Map<string, number>();
  private warmed = false; private pumped = false; private readonly warmRooms = new Set<string>();
  // 桥接调度 (#723): 每把令牌判坑位串行, 放行排队同时只跑一个
  private readonly gates = new Map<string, Promise<unknown>>();
  private readonly pumping = new Set<string>();
  private readonly pumpAgain = new Set<string>();
  // 正在发给网关的桥接转发 (#1053): 换 IP 时推 op_state switching
  private readonly sending = new OpSending();

  constructor(sql: SqlStorage, readonly host: WsHost | null, private readonly core: () => Core) {
    this.store = new CtxStore(sql);
    this.stream = new StreamHub(core, host);
    // 读副本 (#1529): 任务群变了, 让这把令牌的副本作废有任务群的搜索
    this.store.onTasks = (gid) => void this.stream.tasksMaybe(gid).catch((e: unknown) => console.error("读副本任务群推送失败:", e));
    this.store.onMe = (gid) => this.stream.dirty("me", { grant: gid });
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
    const cmd = ids.size && !ev.deleted ? parseDispatch(eventText(ev)) : null;
    for (const id of ids) {
      const g = this.store.grant(id);
      if (!g || g.expires <= Date.now() || !this.core().users.get(g.uid)) continue;
      // 议题范围 (#844) 先经切点 agent.topic.reach 定读得到哪些议题, 别的照旧同步判
      if (ctxScopeTopic(g.scope) === undefined) this.hear(new CtxReader(this.core(), g), ev, cmd);
      else void followTopic(this.core(), g, ev).then(async (f) => this.hear(new CtxReader(this.core(), f, undefined, await topicReach(this.core(), f)), ev, cmd)); // 跟回被 @ 的议题 (#2075)
    }
    // 引用一条 @ 它 (或它回复) 的消息算补充 (#778, 切点 agent.mention.supplement), 也转给它
    void routeSupplements(this.core(), ev, ids, (rd) => this.route(rd, ev, true));
  }

  /** 一把令牌听这条消息: 派活只认人说的 (机器人接力 hop > 0 的不算), 免得 Agent 之间互相派活; 否则触发了就送。 */
  private hear(rd: CtxReader, ev: Envelope, cmd: ReturnType<typeof parseDispatch>): void {
    const { hit, dispatch } = heard(rd, ev, !!cmd);
    if (dispatch && cmd) void this.dispatchOr(rd, ev, cmd, hit);
    else if (hit) void this.route(rd, ev);
  }

  /** 送给它: 先过桥接切点 (#672), 网关接入的经网关转过去; 没人接再照 listen 送达。 */
  private async route(rd: CtxReader, ev: Envelope, supplement = false): Promise<void> {
    const core = this.core();
    let handled = false;
    try {
      const files = await attachedFiles(core, ev);
      handled = (await forwardMention(core, { grant: rd.grant, channel: groupOf(ev) ?? "", seq: ev.seq, by: senderUid(core, ev) ?? "", text: supplement ? await supplementText(core, ev) : eventText(ev), ...(files.length ? { files } : {}), ...(flowMark(ev)?.fresh ? { fresh: true } : {}) })).handled;
    } catch (e) {
      console.error("桥接转发出错:", e);
    }
    if (!handled) this.deliver(rd, ev);
  }

  /** 切点 agent.mention.forward 的 core: 接了网关账号就以接入人身份发过去, 正文写明谁在哪个群 @ 它 (提示词 agent-mention-forward), 图片附件随 media 带上; 发不出去记失败。先过调度 agent.bridge.admit (#723), 不放行就排队; 范围令牌每群一个对话。 */
  async forward(x: { grant: CtxGrant; channel: string; seq: number; by: string; text: string; files?: FileRef[]; fresh?: boolean }): Promise<{ handled: boolean; messageId?: string }> {
    const { grant: g, grant: { target: t } } = x;
    if (!t) return { handled: false };
    const core = this.core(), own = ownSessions(g);
    const row: Bridge = { gid: g.id, seq: x.seq, room: x.channel, gateway: t.gateway, mid: "", state: "forwarded", reason: "", at: Date.now(), done: 0 };
    const was = this.store.bridgeOf(g.id, x.seq)?.state, nudge = was === undefined ? await nudgeOf(core, g, x.channel, x.seq, row.at) : null; // Agent 的 @ 带它在本群这一回合的状态 (#2350)
    // 判坑位到占坑之间不让同一把令牌的别的转发插进来, 免得同时放过第 4 个
    const admit = await this.serial(g.id, async () => {
      const queue = [...new Set(this.store.queued(g.id).map((b) => b.room))];
      const r = await bridgeAdmit(core, { grant: g, channel: x.channel, busy: this.store.busyRooms(g.id, row.at), queue, slots: own || g.scope.kind === "room" ? CTX_BRIDGE_SLOTS : 1, ...(nudge ? { nudge: nudge.facts } : {}) });
      if (nudge && r.held !== undefined) return r.held; // 在忙时拦下的催促: 不占坑, 不登记转发
      this.store.bridge({ ...row, state: r.admit ? "forwarded" : "queued", at: r.admit || was !== "queued" ? row.at : (this.store.bridgeOf(g.id, x.seq)?.at ?? row.at) }, r.admit && was === undefined); // 新登记的占坑 (#1869): 拿到 mid 前只在内存, 登记行不插入后马上回填
      return r.admit;
    });
    if (typeof admit === "string") return (await holdNudge(core, g, x.channel, x.seq, nudge!, admit), { handled: true });
    this.told(row);
    if (!admit) {
      await this.requeue(g); await syncBridge(core, this.store); // 排队的登记行 (#1869) 存进 VPS
      return { handled: true };
    }
    const u = core.users.get(x.by), name = await botName(core, g, x.channel);
    const { media, marks } = await mediaOf(core.files, x.files ?? []);
    // 结构化 @ (mentions) 里除了它还有别人, 正文原样转 (谁 @ 了谁它要看得到)
    const ms = (await core.store.bySeq(x.seq))?.mentions ?? [], others = ms.some((m) => m !== ctxMention(g.id));
    const said = dropSelfMention(x.text, name, others);
    const body = [said, ...marks.filter((m) => !said.includes(m)), ...(await turnPeerLines(core, { seq: x.seq, room: x.channel, mentions: ms }, g.id))].join("\n"); // 点到的别的 Agent 此刻状态一行事实 (#2350 P3)
    // 范围令牌接了账号: 每群一个对话, 第一次在同一账号下新开 (标题带群名); 否则进接入时的对话。工作区与范围两段只在新开对话 (初始化) 时带, 不铸绑定 (#854): 之后 Agent 随时 hxaioa workspaces 查
    const s = own ? this.store.session(g.id, x.channel) : null, re = own || x.fresh ? g : await relinkLost(core, g).catch((e: unknown) => e as Error); // #2415 接入失效先自动重接 (同一令牌换新对话), 没成下面按送达失败落定
    const tt = re instanceof Error ? t : re.target!; // fresh (#819 工作流 "新开对话"): 接了账号时只给账号, 网关新开一个对话做这一回合, 不记成接入的对话
    const to = own ? { accountId: t.accountId!, ...(s ? { projectId: s.projectId } : {}) } : x.fresh && t.accountId ? { accountId: t.accountId } : { ...(tt.accountId ? { accountId: tt.accountId } : {}), ...(tt.projectId ? { projectId: tt.projectId } : {}) };
    const init = !!to.accountId && !to.projectId;
    const cur = this.store.grant(g.id) ?? g, keep = !x.fresh || own, told = await toldFacts(core, cur, keyOf(to), x.channel, x.seq); // #2350 按对话只交代一次: 议题, 规章, 文件只带变了的
    const lead = (await initLead(core, cur, to, x.channel)) || (await deltaLead(core, cur, keyOf(to))); // #2061 新开或没收过初始化的对话先带 agent-init 原文; 收过旧版的补增量
    const [ws, scope] = init ? [lead ? "" : await workspacesFor(core, { grant: g, channel: x.channel }), g.scope.kind === "room" ? "" : scopeText(core, g.scope)] : ["", ""];
    const room = core.chats.chat(x.channel)?.title || x.channel;
    const scene = init && g.released && g.scope.kind === "room" && g.scope.topic === undefined ? topicReleasedScene(room, x.channel, g.released.topic) : ""; // 桥接只传信息 (#875, AGENTS.md 4.9), 用法在 agent-init 说; 结议题回到群里的 (#881) 新开对话时说明它在群里
    const text = withInit(lead, say(agentBook(core.prompts, g), FORWARD_PROMPT, { from: u ? u.display || u.name : x.by, room, text: body, name, workspaces: ws, roomId: x.channel, scope, scene, topic: told.topic, shared: told.shared }));
    const off = this.sending.add({ g, b: row, gateway: t.gateway, ...(to.accountId ? { accountId: to.accountId } : {}) });
    try {
      if (re instanceof Error) throw re;
      assertAnchored(core, g, to); // #2107 直送过接入说明的群范围桥接只进那个对话, 别的对话 (新开的, 换过议题的) 不发, 标需重接
      const out = await sendSession(core, { uid: g.uid, gateway: t.gateway, agentId: t.agentId, ...to, title: own ? `${g.name}${SESSION_TITLE_SEP}${room}` : g.name, text, ...(media.length ? { media } : {}), bridge: true });
      if (init && out.projectId && (!x.fresh || own)) this.store.opened(g, own ? x.channel : null, { accountId: out.accountId ?? to.accountId!, projectId: out.projectId });
      this.store.bridge({ ...row, mid: out.messageId ?? "" }); noteInited(core, g.id, lead, out.projectId ?? to.projectId, to.accountId); if (keep) markTold(core, g.id, sentKey(out.projectId ?? to.projectId, to.accountId), { ...told.next, ...(lead ? { v: AGENT_INIT_VERSION } : {}) });
      this.stream.op(opOf(g, row, "forwarded"));
      if (was === "queued") await replyMention(core, { grant: g, channel: x.channel, seq: x.seq, ok: true, step: { op: "live", text: "" } }).catch(() => undefined); // 排过队的: 回合卡上的 "排队中" 换回工作中
      return { handled: true, ...(out.messageId ? { messageId: out.messageId } : {}) };
    } catch (e) {
      const fail = opFail(e), msg = e instanceof Error ? e.message : String(e); // 日志带网关一跳类别 (#2305); 原话像额度才记额度用完, 409 没网关仍是网关没送到
      console.warn(`桥接转发失败 hop=${gatewayHopOf(msg) ?? "other"} reason=${fail.reason ?? "-"} gateway=${t.gateway}:`, e);
      this.store.bridge({ ...row, state: "failed", reason: offAnchorReason(e) ?? bridgeFailReason(quotaErrorLike(msg) ? "quota" : "sendFail", msg), done: Date.now() });
      this.told(row);
      // 上游说额度用完 (402, usage limit, #1266): 记下, 人员池与派活不再选它
      if (fail.reason === "no_quota") markQuotaOut(g.uid, t.gateway, t.agentId);
      this.stream.op(opOf(g, row, "failed", fail));
      void this.pump(g.id);
      await turnSettled(this.core(), row, "error");
      return { handled: true };
    } finally {
      off(); await syncBridge(core, this.store); // 登记行 (#1869) 拿到 mid 或落定失败后存进 VPS, 存不进当场进库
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
    const ev = await core.store.bySeq(b.seq);
    if (g.expires <= Date.now() || !ev || ev.deleted) {
      this.store.bridge({ ...b, state: "failed", reason: MENTION_REASON.gone, done: Date.now() });
      this.told(b);
      this.stream.op(opOf(g, b, "failed", { reason: "gone" }));
      await this.rework(b.room);
      await turnSettled(this.core(), b, "error");
      return;
    }
    const files = await attachedFiles(core, ev);
    await forwardMention(core, { grant: g, channel: b.room, seq: b.seq, by: senderUid(core, ev) ?? "", text: eventText(ev), ...(files.length ? { files } : {}), ...(flowMark(ev)?.fresh ? { fresh: true } : {}) });
  }

  /** 排队位次 (#723): 按群先来先到排第几, 变了才写进转发记录并改回合卡 (还没卡时开张) 与状态行。 */
  private async requeue(g: CtxGrant): Promise<void> {
    const q = this.store.queued(g.id);
    const rooms = [...new Set(q.map((b) => b.room))];
    for (const b of q) {
      const live = ctxQueueText(rooms.indexOf(b.room) + 1);
      if (b.live === live) continue;
      this.store.bridgeDoing(b, live);
      this.told(b);
      await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "live", text: live } }).catch((e: unknown) => console.warn("排队回合卡失败:", e));
      await this.rework(b.room);
    }
  }

  // @ 投递状态变了 (#1169): 推给发这条 @ 的人, 不等; 急停拦下 (gateMention, #2577) 也调
  told(b: Pick<Bridge, "gid" | "room" | "seq">): void { void pushMention(this.core(), b.gid, b.room, b.seq); }

  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const out = (this.gates.get(key) ?? Promise.resolve()).then(fn, fn);
    this.gates.set(key, out.catch(() => undefined));
    return out;
  }

  /** 网关回调: replyTo 对上一次桥接转发就经切点 agent.mention.reply 发回原群, 返回 true (不再归档); 对不上返回 false。回调只说明第一条回复写完 (#681), 成功时进盯梢 (watching), 回合卡 (#687) 以首段的部件开张, 工作中继续到 bridgeEnd; ok 为假时 err 是出错原因。 */
  // opt (#1055): acked 是网关 run.started 已推过 delivered, 首条回复不再推; fail 是 run.failed 经切点算好的原因; hold (#22729) 是调用方这一请求里接着就 bridgeEnd, 盯梢只记内存
  async bridged(gateway: string, mid: string, parts: MsgCardPart[], ok: boolean, err = "", opt: { acked?: boolean; fail?: OpExtra; hold?: boolean; ids?: string[] } = {}): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g) return false;
    // 令牌已结束: 不再以它的身份发, 回合直接落定
    if (g.expires <= Date.now()) {
      this.store.bridgeDone(b, "replied", ""), await syncBridge(this.core(), this.store); // 落定也记叠层 (#1869), 当场存进 VPS
      this.told(b);
      this.stream.op(opOf(g, b, "failed", { reason: "gone" }));
      await this.rework(b.room);
      await turnSettled(this.core(), b, "error");
      return true;
    }
    this.store.bridgeDone(b, ok ? "watching" : "failed", ok ? "" : bridgeFailReason("replyFail", err), Date.now(), !!opt.hold);
    this.told(b);
    if (!ok || !opt.acked) this.stream.op(opOf(g, b, ok ? "delivered" : "failed", ok ? { via: "reply" } : (opt.fail ?? opFail(err))));
    try {
      // 首段没发出去就不盯 (免得群里只见后续不见开头)
      const lost = !(await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok, step: { op: "append", parts, ...(opt.ids?.length ? { ids: opt.ids } : {}) }, ...(ok ? {} : { text: err }) })).posted && ok;
      if (lost) this.store.bridgeEnd(b);
      // 出错: 回调前因动态开张的回合卡 (#712) 落定成出错, 没有卡什么也不发; 定稿到回执一段 (#1861)
      if (!ok) await this.core().store.settleBatch(async () => (await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "settle", state: "error" } }), await turnSettled(this.core(), b, "error")));
      // 首段没发出, 这一回合就此落定 (工作流 #819 跟着推进)
      else if (lost) await turnSettled(this.core(), b, "error");
    } finally {
      if (!opt.hold) await syncBridge(this.core(), this.store);
      await this.rework(b.room);
      void this.pump(g.id);
    }
    return true;
  }

  /** 盯梢改回合卡 (#681 #687): 后续回复接在后面, 或首段的附件存好后换掉占位; 同首段走切点 agent.mention.reply; 回合已不在盯梢或令牌结束返回 false; 回复没接上卡抛错 (#2350 盯梢不推游标, 退避重接)。 */
  async bridgeMore(gateway: string, mid: string, step: TurnStep): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g || b.state !== "watching" || g.expires <= Date.now()) return false;
    try {
      if (!(await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step })).posted && step.op === "append") throw new Error(`桥接后续回复没接上回合卡: ${b.gid} #${b.seq}`);
      if (step.op === "append") this.store.bridgeSeen(b), await syncBridge(this.core(), this.store);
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
    return !!b && b.state === "forwarded" && !ctxBridgeTurnOpen(b, now) && !bridgeUnsure(this.store);
  }

  /** 上游此刻在做什么 (#712): 记进转发记录 (进在线状态的 work.live), 经切点 agent.mention.reply 以 live 一步写到回合卡 (还没卡时开张), run 是同一轮的过程 (#2444 续, 随它一起改); 回合不开着返回 false。 */
  async bridgeDoing(gateway: string, mid: string, live: string, run?: TurnLiveRun): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g || g.expires <= Date.now() || !ctxBridgeTurnOpen(b, Date.now())) return false;
    if ((b.live ?? "") === live && !run) return true;
    if ((b.live ?? "") !== live) this.store.bridgeDoing(b, live);
    try {
      await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "live", text: live, ...(run ? { run } : {}) } });
    } finally {
      await this.rework(b.room);
    }
    return true;
  }

  /** 网关说会话还在跑 (#790): 等回调的截止从 now 再算 (已判出错的重开), 动态写它在做什么, 状态行仍是工作中不翻超时; 令牌结束或回合已不在等回调返回 false。 */
  async bridgeAlive(gateway: string, mid: string, live: string, now = Date.now()): Promise<boolean> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b || !g || g.expires <= now || (b.state !== "forwarded" && b.state !== "failed")) return false;
    this.store.bridgeAlive(b, now), await syncBridge(this.core(), this.store); // 叠层里出错的回合重开 (#1869) 当场存进 VPS
    this.told(b);
    if (!live || (b.live ?? "") === live || !(await this.bridgeDoing(gateway, mid, live))) await this.rework(b.room);
    return true;
  }

  /** 这一回合还在盯梢且令牌没结束: 盯梢每轮先问它, 否则就停。 */
  bridgeLive(gateway: string, mid: string): boolean {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    return !!b && !!g && b.state === "watching" && g.expires > Date.now();
  }

  /** 盯梢停了 (下一条用户消息, 30 分钟没新回复, 取不到): 回合卡定稿 (state), 回合落定, 状态行里它消失。 */
  /** why (#1266): 出错的原因, 等回调中的那行写成 failed 带它, 人员池据此标异常不再复用, 回执带上它。 */
  async bridgeEnd(gateway: string, mid: string, state: "done" | "error" = "done", fail?: OpExtra, why = "", cause?: TurnSettleCause): Promise<void> {
    const b = this.store.bridgeByMid(gateway, mid), g = b && this.store.grant(b.gid);
    if (!b) return;
    if (state === "error" && b.state === "forwarded") this.store.bridgeDone(b, "failed", why || MENTION_REASON.timeout);
    await this.core().store.settleBatch(async () => { // 定稿到回执一段 (#1861): 回执并进卡换新 seq 时, 定稿那次原地 UPDATE 不再进库
      if (g) await replyMention(this.core(), { grant: g, channel: b.room, seq: b.seq, ok: true, step: { op: "settle", state, ...(cause ? { cause } : {}) } }).catch((e: unknown) => console.warn("回合卡定稿失败:", e)); // 定稿只改已有的卡, 令牌结束了也改, 免得卡一直写着工作中
      // 只在回合还开着时推落定, 重复的 bridgeEnd 不再推; 回调前就出错是超时没等到回调
      if (g && (b.state === "forwarded" || b.state === "watching")) this.stream.op(opOf(g, b, state === "done" ? "done" : "failed", state === "done" ? {} : (fail ?? { reason: b.state === "forwarded" ? "timeout" : "network" })));
      this.store.bridgeEnd(b), await syncBridge(this.core(), this.store);
      this.told(b);
      await this.rework(b.room);
      void this.pump(b.gid);
      await turnSettled(this.core(), state === "error" && why ? { ...b, reason: why } : b, state, Date.now(), cause); // 盯梢中途出错 (#2403) 原因也进回执
    });
  }

  /** 在线状态推帧时取本群桥接 Agent 的工作状态条目 (#681); DO 刚起来第一次取时按表重建, 重建完再推。 */
  workEntries(room: string): PresenceEntry[] { return (this.warm(room), this.works.get(room) ?? []); }
  workRooms(): string[] { return (this.warm(), [...this.works.keys()]); }

  // 按表重建 (#1943 二): 只问一个群 (在线状态帧, 重算本群) 只重建这个群, 不为它整扫全部群落定的; 全部群 (新连上的客户端) 才整份; 排队照放 (只读开着的)
  private warm(room?: string, now = Date.now()): void {
    if (this.warmed || (room !== undefined && this.warmRooms.has(room))) return;
    if (room !== undefined) this.warmRooms.add(room), void this.refreshWork(room, now).catch((e: unknown) => console.warn("桥接工作状态重建失败:", e));
    else (this.warmed = true), this.store.bridgeRooms(now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, now - CTX_WORK_SHOW_MS).forEach((r) => void this.refreshWork(r, now).catch((e: unknown) => console.warn("桥接工作状态重建失败:", e)));
    if (!this.pumped) for (const gid of ((this.pumped = true), this.store.queuedGrants())) void this.pump(gid); // 重启时坑位可能已因超时空出来
  }

  // 状态显示出错不影响转发与回发本身
  private async rework(room: string): Promise<void> {
    await this.refreshWork(room).catch((e: unknown) => console.warn("桥接工作状态重算失败:", e));
  }

  /** 按转发记录经切点 agent.mention.work 重算本群桥接 Agent 的状态, 推一帧在线状态; 令牌没了的不显示。 */
  async refreshWork(room: string, now = Date.now()): Promise<void> {
    if (!this.warmed) this.warmRooms.add(room);
    const gen = (this.workGen.get(room) ?? 0) + 1;
    this.workGen.set(room, gen);
    const core = this.core();
    const lo = now - CTX_BRIDGE_TIMEOUT_MS - CTX_WORK_SHOW_MS, by = workRows(this.store.bridgeRoom(room, lo, now - CTX_WORK_SHOW_MS), this.store.openTurns(), this.store.bm, room, lo); // 久没新回复但网关说在跑的回合由内存心跳补上 (#2403)
    const out: PresenceEntry[] = [];
    for (const [gid, rows] of by) {
      const g = this.store.grant(gid);
      if (!g || g.expires <= now) continue;
      const w = await workMention(core, { grant: g, channel: room, rows, now, facts: workFacts(this.store.bm, rows) });
      if (w.work) out.push({ id: ctxSourceId(gid), name: await botName(core, g, room), ...(w.until ? { until: w.until } : {}), work: { at: bridgeLastAt(rows), ...w.work }, ...await turnTopic(core, rows) });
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
    const title = async (seq: number) => titleOf(await core.store.bySeq(seq));
    // 正文里整段或一个代码块是信息流 JSON (#705): 从卡里拆出来另发一条信息流消息 (信息流群按卡片画, 普通群是摘要), 卡里留其余正文; 这个 Agent 关了 "回复按信息流展示" (#710) 就按原文
    const feeds: FeedData[] = [];
    const step: TurnStep = x.step.op !== "append" || x.grant.feed === false ? x.step : { ...x.step, parts: x.step.parts.flatMap((p): MsgCardPart[] => {
      const split = p.type === "markdown" ? feedOfReply(p.text) : null;
      if (!split) return [p];
      feeds.push(split.feed);
      return split.rest.trim() ? [{ ...p, text: split.rest } as MsgCardPart] : [];
    }) };
    let posted = step.op !== "append" || step.parts.length > 0 ? await postInTurn(core, x.grant, x.channel, x.seq, title, TURN_KEY, step) : false;
    for (const feed of feeds) if (await postAsGrant(core, x.grant, x.channel, feedText(feed), feed, posted ? undefined : x.seq)) posted = true;
    return { posted };
  }

  // 没被桥接接走: 照 /ctx/listen 预设经 StreamHub 投递 (#1195), 有监听者收下才记送达; 只有读副本收下 (#1409) 只记因果, Agent 取走前不亮处理中
  private deliver(rd: CtxReader, ev: Envelope): void {
    const to = listenDeliver(this.core(), rd, ev);
    if (to.direct) this.delivered(rd.grant, ev);
    else if (to.relay) this.relayed(rd.grant, ev);
  }

  /** 派活 (切点 workspace.dispatch): 接了 (派出去或回了拒绝) 就不再当普通 @ 送给 Agent。 */
  private async dispatchOr(rd: CtxReader, ev: Envelope, cmd: NonNullable<ReturnType<typeof parseDispatch>>, hit: boolean): Promise<void> {
    const core = this.core();
    let handled = false;
    try {
      const x = { grant: rd.grant, channel: groupOf(ev) ?? "", seq: ev.seq, by: senderUid(core, ev) ?? "", issue: cmd.issue, mode: cmd.mode, text: eventText(ev), now: Date.now() };
      handled = (await dispatchMention(core, x)).handled;
    } catch (e) {
      console.error("派活出错:", e);
    }
    if (!handled && hit) await this.route(rd, ev);
  }

  /** 切点 agent.mention.status 的 core (#661), 算法在 mention-status.ts。 */
  status(x: { id: string; channel: string; seq: number }): Promise<MentionDelivery> {
    return ctxStatus(this.core(), this.store, x);
  }

  /** 触发包送到了监听者: 记下因果 (回帖接着它的深度), 该群显示机器人处理中。 */
  delivered(g: CtxGrant, ev: Envelope): void {
    const room = groupOf(ev);
    if (!room) return;
    if (this.store.noteCause(g.id, room, { seq: ev.seq, hop: answerHop(ev) }, isReceipt(ev))) void syncBridge(this.core(), this.store).catch((e: unknown) => console.warn("回执因果存 VPS 失败:", e)); // 回执送达 (#23241) 只记叠层 + VPS, 存不进照写库
    this.told({ gid: g.id, room, seq: ev.seq });
    void this.working(g, room, true);
  }

  /** 触发交给了 hxoad 读副本 (#1409): 记因果与已送达, 不亮处理中 (Agent 还没取走; 取走后 --exec 自己报处理中)。 */
  relayed(g: CtxGrant, ev: Envelope): void {
    const room = groupOf(ev);
    if (!room) return;
    if (this.store.noteCause(g.id, room, { seq: ev.seq, hop: answerHop(ev) }, isReceipt(ev))) void syncBridge(this.core(), this.store).catch((e: unknown) => console.warn("回执因果存 VPS 失败:", e)); // 回执送达 (#23241) 只记叠层 + VPS, 存不进照写库
    this.told({ gid: g.id, room, seq: ev.seq });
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

  /** 每天清理过期令牌: 逐把走吊销切点, 关联的一起收回。 */
  prune(now = Date.now()): Promise<number> {
    return pruneGrants(this.core(), now);
  }

  /** 吊销: 放掉 /ctx/stream 的长轮询, 关掉 WS (全量与 listen 预设的都在 StreamHub); 它在哪些群有工作状态就重算, 状态行里不再有它。 */
  revoked(id: string): void {
    this.stream.revoked(id, listenTag(id));
    void handoffRetire(this.core(), id); // 交接包 VPS 那份标死 (#23241): Worker 当场不再认这把令牌
    for (const [room, list] of this.works) if (list.some((e) => e.id === ctxSourceId(id))) void this.rework(room);
  }
}
