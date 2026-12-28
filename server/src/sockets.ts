import { ANDROID_DEVICE_PREFIX, type ClientKind, type CtxStreamFilter, type Envelope, type HostCard, type MsgFrame, type StreamRole, globMatch, quietDrops } from "@hx-aioa/protocol";
import { groupOf } from "./store";
import { PROTO_LEGACY, PROTO_V1 } from "./constants";
import { eventText } from "./event-text";

// 旧客户端只认 msg 帧: 任何事件压成一行文本, seq 与新模型连续
export function toMsgFrame(ev: Envelope): MsgFrame {
  const frame: MsgFrame = { t: "msg", seq: ev.seq, ts: ev.ts, src: ev.source.id, body: { kind: "text", text: eventText(ev) } };
  if (ev.cid) frame.cid = ev.cid;
  return frame;
}

export type Attachment = {
  device: string;
  proto: typeof PROTO_LEGACY | typeof PROTO_V1;
  role: StreamRole;
  keyId?: string;
  agents?: string[];
  watch?: string[];
  offer?: string[];
  demand?: string[];
  host?: HostCard;
  // 探针: key 带 probe:shell; 两端: 进行中的终端会话 id
  shell?: boolean;
  // 探针: key 带 probe:agent (Agent GUI)
  agent?: boolean;
  terms?: string[];
  // 人的连接: 账号 id; member 为子号, 只收自己所在群的消息
  uid?: string;
  member?: boolean;
  // 安卓后台常驻连接: 不推 presence
  bg?: boolean;
  // 后台安静 (#2224): 这条连接上没有界面在看, 协议 QUIET_DROP_FRAMES 里的流式帧不发
  quiet?: true;
  // role=chat (CLI 长连): 能读的群 (通配) 与显示名
  reads?: string[];
  name?: string;
  // 外接令牌的 WS 监听 (#266): 令牌 id
  ctx?: string;
  // 外接令牌的全局消息流 (#1033): 订阅条件 (过了切点 ctx.stream.subscribe 的)
  stream?: CtxStreamFilter;
  // hxoad 读副本的流连接 (#1409): 也收触发与 dirty 帧
  relay?: true;
  // Worker 代等 /ctx/listen 长轮询的连接: 触发交给它不算送达, Worker 出回应那一问才记
  held?: true;
  // 读副本连接对应的 hxoa 推送接入 id (#1426): 断开时 Hub 当场判那台 hxoad 离线
  hxoa?: string;
  // 读副本连接 (#2033): 副本缓存按哪组任务群建的 (排序后逗号连), 休眠醒来照认, 任务群变了才比读防护
  tasks?: string;
  // 这条读副本连接对应接入上一次心跳的指纹与收到时刻 (#1547): DO 换实例后接上, 内容没变的第一条心跳不再当变了
  hxoaBeat?: { sig: string; at: number };
  // 握手时带的端与构建号 (#156), 插件界面按它过滤; 老客户端不带
  client?: ClientKind;
  cb?: number;
};

export function trySend(ws: WebSocket, text: string): boolean {
  try {
    ws.send(text);
    return true;
  } catch {
    return false;
  }
}

export const sendFrame = (ws: WebSocket, frame: unknown) => trySend(ws, JSON.stringify(frame));
export const attOf = (ws: WebSocket) => ws.deserializeAttachment() as Attachment;

export function aidOf(data: string): string | undefined {
  try {
    return (JSON.parse(data) as { aid?: string }).aid;
  } catch {
    return undefined;
  }
}

type Conn = { ws: WebSocket; a: Attachment };
const OWNER_KEY = "";
// 人的连接按账号分好: 主人的 (非子号) 与各子号的; 只在连上 / 断开时重建, 推消息不再逐个解 attachment
type Index = { owner: Conn[]; byUid: Map<string, Conn[]> };

// 连接分组与广播: 全部状态在 attachment 里, 休眠唤醒后照样可用
// 该设备有前台长连接 (页面开着); 安卓后台连接不算
export function foregroundOn(list: WebSocket[], device: string): boolean {
  return list.some((ws) => {
    const a = attOf(ws);
    return a.device === device && a.role === "client" && !a.bg;
  });
}

export class Sockets {
  private index: Index | null = null;
  // 已有消息的正文变了 (改消息) 的群与那条消息 (#1409, #1680): hxoad 读副本据此作废; 表情, 投票, 钉, 回合临时帧不改外接读到的内容, 不经这里; 新消息走全局流
  onTouched?: (room: string, ev: Envelope) => void;

  constructor(
    private readonly all: () => WebSocket[],
    // 这条事件所在群的成员账号 id; 主人的连接总是收到
    private readonly audience: (ev: Envelope) => Set<string>,
    // 主人看不到的群 (别人之间的单聊)
    private readonly hidden: (grp: string) => boolean = () => false,
  ) {}

  /** 后台安静开关 (#2224): 改附件并重建分组, 分组缓存着附件。 */
  setQuiet(ws: WebSocket, on: boolean): void {
    const { quiet: _q, ...rest } = attOf(ws);
    ws.serializeAttachment(on ? { ...rest, quiet: true } : rest);
    this.index = null;
  }

  /** 有连接连上或断开: 下次推送时重建分组。gone 是正在关的那条 (关闭回调里它还在列表中)。 */
  reset(gone?: WebSocket): void {
    this.index = null;
    if (!gone) return;
    this.gone.add(gone);
    const a = attOf(gone);
    for (const f of this.onGone) f(gone, a);
    if (a.role === "client" && !a.bg) this.left.set(a.member ? (a.uid ?? "") : OWNER_KEY, Date.now());
  }

  private readonly gone = new WeakSet<WebSocket>();
  // 连接断开时要知道的 (如 hxoa 读副本判离线, #1426); 只在内存, 附件此时还没清
  readonly onGone: ((ws: WebSocket, att: Attachment) => void)[] = [];
  // 人的前台连接最近断开的时间 (#130), 只在内存; 主人记在 OWNER_KEY 下
  private readonly left = new Map<string, number>();

  private idx(): Index {
    if (this.index) return this.index;
    const out: Index = { owner: [], byUid: new Map() };
    for (const ws of this.all()) {
      if (this.gone.has(ws)) continue;
      const a = attOf(ws);
      if (a.role !== "client") continue;
      if (!a.member) out.owner.push({ ws, a });
      else if (a.uid) out.byUid.set(a.uid, [...(out.byUid.get(a.uid) ?? []), { ws, a }]);
    }
    this.index = out;
    return out;
  }

  /** 有前台连接 (安卓后台常驻连接不算) 的账号; 主人的连接记成 ownerId。 */
  onlineUids(ownerId: string): Set<string> {
    const { owner, byUid } = this.idx();
    const out = new Set<string>();
    if (owner.some((x) => !x.a.bg)) out.add(ownerId);
    for (const [uid, conns] of byUid) if (conns.some((x) => !x.a.bg)) out.add(uid);
    return out;
  }

  /** 主人的安卓连着 (前台与后台常驻都算: 两种都收 ev 帧, 也都回 ack), 兜底推送据此决定等不等 ack。 */
  androidOnline(): boolean {
    return this.idx().owner.some((x) => x.a.device.startsWith(ANDROID_DEVICE_PREFIX));
  }

  /** 有连接的子号 (含安卓后台连接); 主人另算。 */
  uids(): string[] {
    return [...this.idx().byUid.keys()];
  }

  /** 这个账号的前台连接最近一次断开的时间, 没记过返回 0。 */
  leftAt(uid: string, ownerId: string): number {
    return this.left.get(uid === ownerId ? OWNER_KEY : uid) ?? 0;
  }

  clients(): WebSocket[] {
    return this.all().filter((ws) => attOf(ws).role === "client");
  }

  agentSockets(agentId: string): WebSocket[] {
    return this.all().filter((ws) => {
      const a = attOf(ws);
      return a.role === "agent" && (a.agents ?? []).includes(agentId);
    });
  }

  onlineAgents(): Set<string> {
    const out = new Set<string>();
    for (const ws of this.all()) {
      const a = attOf(ws);
      if (a.role === "agent") for (const id of a.agents ?? []) out.add(id);
    }
    return out;
  }

  /** CLI 长连里能读这个群的 (含订全局流的群密钥, #1195; presence 的 "在监听" 按它)。 */
  listeners(channel: string): WebSocket[] {
    return this.all().filter((ws) => {
      const a = attOf(ws);
      return a.role === "chat" && (a.reads ?? []).some((p) => globMatch(p, channel));
    });
  }

  // 收 ev 帧的 CLI 长连: 只有 role=chat 旧入口; 订全局流的 (有 ctx) 收它自己的 ctx_stream 帧
  private evListeners(channel: string): WebSocket[] {
    return this.listeners(channel).filter((ws) => !attOf(ws).ctx);
  }

  /** 某把 key 的 CLI 长连 (定时巡群的云 Agent收 guide 帧, 插件 Agent 收指令更新)。 */
  chatSockets(keyId: string): WebSocket[] {
    return this.all().filter((ws) => {
      const a = attOf(ws);
      return a.role === "chat" && a.keyId === keyId;
    });
  }

  /** 发给看得到这个群的人 (只用于 presence): 主人的连接都收, 子号只在群成员里时收, 安卓后台连接不收。 */
  toChannel(members: Set<string>, frame: unknown): void {
    const text = JSON.stringify(frame);
    const { owner, byUid } = this.idx();
    const conns = [...owner, ...[...members].flatMap((u) => byUid.get(u) ?? [])];
    for (const { ws, a } of conns) if (a.proto === PROTO_V1 && !a.bg) trySend(ws, text);
  }

  // 新客户端收 ev 帧, 旧客户端收压成一行的 msg 帧; 子号只查本群成员的连接
  deliverEv(ev: Envelope): number {
    const v1 = JSON.stringify({ t: "ev", ev });
    const legacy = JSON.stringify(toMsgFrame(ev));
    const grp = groupOf(ev);
    let n = 0;
    for (const { ws, a } of this.evConns(ev)) if (trySend(ws, a.proto === PROTO_V1 ? v1 : legacy)) n += 1;
    // CLI 长连: 只给能读这个群的, 不计入送达 (送达只看人的设备)
    if (grp) for (const ws of this.evListeners(grp)) trySend(ws, v1);
    return n;
  }

  /** 跟着某条消息的轻量帧 (表情反应 #999): 收的人同这条的 ev 帧, 只给 v1 连接; textChanged: 正文变了 (改消息), 读副本要作废。 */
  toEvAudience(ev: Envelope, frame: unknown, textChanged = false): void {
    const text = JSON.stringify(frame);
    const grp = groupOf(ev);
    const drop = quietDrops(frame);
    for (const { ws, a } of this.evConns(ev)) if (a.proto === PROTO_V1 && !(drop && a.quiet)) trySend(ws, text);
    if (grp) for (const ws of this.evListeners(grp)) trySend(ws, text);
    if (grp && textChanged) this.onTouched?.(grp, ev);
  }

  // 一条消息的收件连接: 主人 (群对主人不隐藏时) 加群成员的; 子号只查本群成员
  private evConns(ev: Envelope): Conn[] {
    const grp = groupOf(ev);
    const { owner, byUid } = this.idx();
    const members = byUid.size && grp ? [...this.audience(ev)].flatMap((u) => byUid.get(u) ?? []) : [];
    return grp && this.hidden(grp) ? members : [...owner, ...members];
  }

  /** 主人看不到的群 (别人之间的单聊, 别的账号自己的通知群): 主人的推送与兜底推送都不含它。 */
  ownerHides(grp: string | null): boolean {
    return !!grp && this.hidden(grp);
  }

  // 只有 v1 客户端认识的帧 (task, task_log, agents, settings), 只给主人
  toV1Clients(frame: unknown): void {
    const text = JSON.stringify(frame);
    const drop = quietDrops(frame);
    for (const { ws, a } of this.idx().owner) if (a.proto === PROTO_V1 && !(drop && a.quiet)) trySend(ws, text);
  }

  /** 同 toV1Clients, 但按连接出帧 (如按端裁剪工作台); 同一端同一构建号只算一次, 返回 null 的不发。 */
  toV1ClientsBy(frameOf: (a: Attachment) => unknown): void {
    const memo = new Map<string, string | null>();
    for (const { ws, a } of this.idx().owner) {
      if (a.proto !== PROTO_V1) continue;
      const key = `${a.client ?? ""}:${a.cb ?? ""}`;
      if (!memo.has(key)) {
        const f = frameOf(a);
        memo.set(key, f === null || (a.quiet && quietDrops(f)) ? null : JSON.stringify(f));
      }
      const text = memo.get(key);
      if (text) trySend(ws, text);
    }
  }

  // 群资料变化之类所有人都该知道的轻量通知
  toAllClients(frame: unknown): void {
    const text = JSON.stringify(frame);
    const { owner, byUid } = this.idx();
    const drop = quietDrops(frame);
    for (const { ws, a } of [...owner, ...[...byUid.values()].flat()]) if (a.proto === PROTO_V1 && !(drop && a.quiet)) trySend(ws, text);
  }

  /** 按收帧人分别出帧 (群资料按各自视图): owner 为主人的连接, 其余按子号账号; 返回 null 的不发。 */
  toEach(uids: Iterable<string>, frameOf: (uid: string | null) => unknown): void {
    const { owner, byUid } = this.idx();
    const send = (conns: Conn[], f: unknown) => {
      if (f === null) return;
      const text = JSON.stringify(f);
      const drop = quietDrops(f);
      for (const { ws, a } of conns) if (a.proto === PROTO_V1 && !(drop && a.quiet)) trySend(ws, text);
    };
    if (owner.length) send(owner, frameOf(null));
    for (const u of new Set(uids)) {
      const conns = byUid.get(u);
      if (conns?.length) send(conns, frameOf(u));
    }
  }

  /** 某个账号的全部设备 (主人的账号 id 也可以)。 */
  toUser(uid: string, ownerId: string, frame: unknown): void {
    const text = JSON.stringify(frame);
    const conns = uid === ownerId ? this.idx().owner : (this.idx().byUid.get(uid) ?? []);
    const drop = quietDrops(frame);
    for (const { ws, a } of conns) if (a.proto === PROTO_V1 && !(drop && a.quiet)) trySend(ws, text);
  }
}
