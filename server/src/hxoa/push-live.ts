import { HXOA_PUSH_OFFLINE_MS, presenceOf, staleMsOf, type HxoaHeartbeat, type HxoaPresence, type HxoaPushLane, type HxoaState, type HxoaTokenEvent, type MappedAgent, type MappedAgentState, type Mapping, type MappingStatus } from "@hx-aioa/protocol";

// 心跳的 at 与服务端时间差超过这么多当重放, 不生效
export const PUSH_SKEW_MS = 300_000;
// 心跳断了这么久就忘掉推送状态, 回到轮询: hxoad 那边关了推送或丢了密钥时不至于一直显示离线
export const PUSH_FORGET_MS = 600_000;
// 令牌事件去重 (#1355, 代替落库的 UNIQUE (conn, at, event, tok)): 每条接入记最近这么多把键, 满了丢最早的
export const TOKEN_SEEN_KEEP = 256;
// 读副本 WS 按 hxoa 接入打的标签前缀 (#1426), 与 ctx: s: ctxs: ctxr 不撞
export const HXOA_WS_TAG_PREFIX = "hxoa:";
export const WS_OPEN = 1;
// Worker 收推送 (#1806): Worker 带它问, Hub 回包同名头交验签密钥, Worker 记下并剥掉; 外部请求带来的在 Worker 入口剥掉
export const HEADER_HXOA_NEXT = "X-Aioa-Hxoa-Next";

type Tok = { label: string; ws: string; branch?: string };
// beatAt 是收到心跳的服务端时刻 (判在线用它, 不信 hxoad 的钟), at 是心跳自带的时刻 (只用来挡重放)
type Live = { beatAt: number; at: number; beat: HxoaHeartbeat; staleMs: number; roster?: Map<string, Tok> };
export type PushApplied = "ok" | "replay";

/** 状态词与 mapping-status 的 agentState 同一套: 在跑 → 在做; 计划做完 → 已结束; idle → 等待; 其余空闲。 */
export function laneState(l: HxoaPushLane | undefined): MappedAgentState {
  if (!l) return "idle";
  if (l.state === "working") return "working";
  if (l.step && l.step.total > 0 && l.step.done >= l.step.total) return "ended";
  return l.state === "idle" ? "waiting" : "idle";
}

const latest = (lanes: HxoaPushLane[]) => lanes.reduce<HxoaPushLane | undefined>((a, b) => (!a || (b.last ?? 0) > (a.last ?? 0) ? b : a), undefined);

/**
 * hxoad 推来的在线与进度, 只在内存 (在线状态不落库); 服务重启后为空, 读状态回到轮询, 下一次心跳 (至多一个保活间隔) 补上。
 * 心跳不带令牌名与分支, 名单 (roster) 取最近一次轮询, 令牌事件 created / deleted 增删。
 */
export class PushLive {
  private readonly conns = new Map<string, Live>();
  // 轮询 activity 读到的当前那步标题 (心跳不带), 按 连接\n令牌 记最近一次; 只在内存, 换步后不再用
  private readonly titles = new Map<string, { done: number; title: string; items?: string[] }>();
  // 收过的令牌事件 at|event|tok, 按接入; Set 按插入序, 丢最早的
  private readonly seen = new Map<string, Set<string>>();
  // 读副本 WS 断开的时刻 (#1426): 之后没新心跳就当场离线; 只在内存
  private readonly downAt = new Map<string, number>();
  // 这条接入此刻有没有开着的读副本 WS (#1426), 建 Hub 时接上宿主
  wsUp: (conn: string) => boolean = () => false;

  heartbeat(conn: string, b: HxoaHeartbeat, now: number): PushApplied {
    const cur = this.conns.get(conn);
    if (Math.abs(now - b.at) > PUSH_SKEW_MS || (cur && b.at <= cur.at)) return "replay";
    this.conns.set(conn, { beatAt: now, at: b.at, beat: b, staleMs: staleMsOf(b.keepaliveS), ...(cur?.roster ? { roster: cur.roster } : {}) });
    return "ok";
  }

  /** 最近一次心跳报的 hxoad 版本 (如 hxoad/2.31.16); 这次服务启动后没收到过给空。 */
  server(conn: string): string {
    return this.conns.get(conn)?.beat.server ?? "";
  }

  /** 读副本 WS 最后一条断了 (#1426): 记下时刻, 之后来心跳才算回来。 */
  wsDown(conn: string, now: number): void {
    this.downAt.set(conn, now);
  }

  /** 按开着的 WS 判在线的探针: 宿主里打了这条接入标签且附件也认它的开着的连接 (设备名是客户端给的, 只看标签会被冒用)。 */
  static wsProbe(host: { getWebSockets(tag?: string): WebSocket[] } | null | undefined): (conn: string) => boolean {
    return (conn) => !!host?.getWebSockets(HXOA_WS_TAG_PREFIX + conn).some((ws) => ws.readyState === WS_OPEN && (ws.deserializeAttachment() as { hxoa?: string } | null)?.hxoa === conn);
  }

  /** 令牌事件重放: 离服务端时间超过 PUSH_SKEW_MS, 或这条接入收过同一条 (at, 事件, 令牌); 只在内存, 重启后窗口内的重发会再生效一次 (幂等, 只改名单与在线)。 */
  tokenSeen(conn: string, e: HxoaTokenEvent, now: number): PushApplied {
    if (Math.abs(now - e.at) > PUSH_SKEW_MS) return "replay";
    const k = `${e.at}|${e.event}|${e.token.id}`;
    let s = this.seen.get(conn);
    if (!s) this.seen.set(conn, (s = new Set()));
    if (s.has(k)) return "replay";
    s.add(k);
    if (s.size > TOKEN_SEEN_KEEP) s.delete(s.values().next().value as string);
    return "ok";
  }

  /** 令牌事件只改名单 (删了的也移出在线); connected / bye / offline 只动在线点, 并进下一次心跳的 online_tokens (#1806, 最多晚约 60 秒)。 */
  token(conn: string, e: HxoaTokenEvent): void {
    const cur = this.conns.get(conn);
    if (!cur) return;
    const t = e.token;
    if (e.event === "created") cur.roster?.set(t.id, { label: t.label, ws: e.workspace?.id ?? t.workspace });
    if (e.event !== "deleted") return;
    cur.roster?.delete(t.id);
    for (const w of cur.beat.workspaces) w.online = w.online.filter((x) => x !== t.id);
  }

  /** 验签通过的令牌事件也说明 hxoad 还活着 (#1806): 刷新判在线用的时刻, 没收到过心跳的不记。 */
  touch(conn: string, now: number): void {
    const cur = this.conns.get(conn);
    if (cur && now > cur.beatAt) cur.beatAt = now;
  }

  /** 轮询读到的令牌名单 (轮询本身证明不了推送在通, 不动心跳)。 */
  seed(conn: string, s: HxoaState): void {
    const cur = this.conns.get(conn);
    if (!cur) return;
    cur.roster = new Map(s.workspaces.flatMap((w) => w.tokens.map((t): [string, Tok] => [t.id, { label: t.label, ws: w.id, ...(t.worker?.branch ? { branch: t.worker.branch } : {}) }])));
  }

  presence(conn: string, now: number): HxoaPresence {
    let cur = this.conns.get(conn);
    if (cur && now - cur.beatAt > Math.max(PUSH_FORGET_MS, cur.staleMs + HXOA_PUSH_OFFLINE_MS)) (this.conns.delete(conn), (cur = undefined));
    const down = this.downAt.get(conn);
    if (!cur) return down !== undefined ? "offline" : "unknown";
    if (this.wsUp(conn)) return "online";
    if (down !== undefined && cur.beatAt <= down) return "offline";
    return presenceOf(cur.beatAt, now, cur.staleMs);
  }

  /** 心跳新鲜时它报的工作区 id (读状态超时也能认出那台还活着, #1260); 没心跳或已过期返回 null。 */
  beatWs(conn: string, now: number): string[] | null {
    if (this.presence(conn, now) !== "online") return null;
    return this.conns.get(conn)!.beat.workspaces.map((w) => w.id);
  }

  /** 心跳新鲜时它报的工作区 (id 与名字); 开通读不到真状态时拿它判同名 (#1212)。 */
  beatList(conn: string, now: number): { id: string; name: string }[] | null {
    if (this.presence(conn, now) !== "online") return null;
    return this.conns.get(conn)!.beat.workspaces.map((w) => ({ id: w.id, name: w.name }));
  }

  /** 开通刚建好的工作区记进心跳快照 (下一次心跳会带上): 状态读得慢时列表照样认它在线, 当场给登录 (#1212)。 */
  noteWs(conn: string, w: { id: string; name: string }): void {
    const cur = this.conns.get(conn);
    if (!cur || cur.beat.workspaces.some((x) => x.id === w.id)) return;
    cur.beat = { ...cur.beat, workspaces: [...cur.beat.workspaces, { ...w, tokens: 0, online: [] }] };
  }

  beatAt(conn: string): number | undefined {
    return this.conns.get(conn)?.beatAt;
  }

  drop(conn: string): void {
    this.conns.delete(conn);
    this.downAt.delete(conn);
    this.seen.delete(conn);
    for (const k of this.titles.keys()) if (k.startsWith(`${conn}\n`)) this.titles.delete(k);
  }

  /** 记下轮询读到的当前那步标题, 心跳拼此刻进度时带上 (#807)。 */
  stepTitle(conn: string, tok: string, done: number, title: string, items?: string[]): void {
    this.titles.set(`${conn}\n${tok}`, { done, title, ...(items ? { items } : {}) });
  }

  /** 心跳新鲜时这把连接令牌最近有动静的那条, 带上名单里的分支与同一步的标题 (#807 无卡进度); 离线或没心跳返回 null。 */
  lane(conn: string, tok: string, now: number): { lane: HxoaPushLane; at: number; branch?: string; title?: string; items?: string[] } | null {
    if (this.presence(conn, now) !== "online") return null;
    const cur = this.conns.get(conn)!;
    const lane = latest(cur.beat.lanes.filter((l) => l.tok === tok));
    if (!lane) return null;
    const branch = this.branch(conn, tok);
    const t = this.titles.get(`${conn}\n${tok}`);
    // 心跳自带步骤名 (#879) 优先, 旧 hxoad 不带时用活动页或轮询读到的同一步
    const title = lane.stepTitle ?? (t && lane.step && t.done === lane.step.done ? t.title : undefined);
    const items = t?.items && lane.step && t.items.length === lane.step.total ? t.items : undefined;
    return { lane, at: lane.last ?? cur.beat.at, ...(branch ? { branch } : {}), ...(title ? { title } : {}), ...(items ? { items } : {}) };
  }

  /** 最近一次轮询记下的这个连接令牌的 worker 分支 (心跳不带)。 */
  branch(conn: string, tok: string): string | undefined {
    return this.conns.get(conn)?.roster?.get(tok)?.branch;
  }

  /**
   * 切点 workspace.status.read 里推送这一半: 心跳新鲜且有名单时用推送拼状态, 3 分钟没心跳给离线;
   * 返回 null 表示该轮询 (没心跳, 没名单, 或有待补删的令牌要趁在线删)。
   */
  status(m: Mapping, grants: ReadonlyMap<string, string>, unrevoked: readonly string[], now: number): MappingStatus | null {
    const p = this.presence(m.conn, now);
    if (p === "offline") return { online: false, checkedAt: now, agents: [] };
    const cur = this.conns.get(m.conn);
    if (p !== "online" || !cur?.roster || unrevoked.length) return null;
    const ws = cur.beat.workspaces.find((w) => w.id === m.ws);
    if (!ws) return { online: false, checkedAt: cur.beatAt, agents: [] };
    const agents = [...cur.roster].filter(([, t]) => t.ws === m.ws).map(([tok, t]) => {
      const lane = latest(cur.beat.lanes.filter((l) => l.tok === tok && l.ws === m.ws));
      const grant = grants.get(tok);
      const a: MappedAgent = {
        tok,
        ...(grant ? { grant } : {}),
        name: t.label || lane?.label || tok,
        state: laneState(lane),
        ...(lane?.step ? { planStep: lane.step.done, planTotal: lane.step.total } : {}),
        ...(lane?.ckpt ? { ckpt: { ...lane.ckpt, at: new Date(lane.last ?? cur.beat.at).toISOString() } } : {}),
        ...(t.branch ? { branch: t.branch } : {}),
        ...(lane?.last !== undefined ? { last: lane.last } : {}),
        online: ws.online.includes(tok),
      };
      return a;
    });
    return { online: true, checkedAt: cur.beatAt, agents };
  }
}

/** 心跳里每个连接令牌最近有动静的那条, 换成群工作区一行的形状 (进度卡用, #612 P11); 名字与分支心跳不带, 取名单。 */
export function beatAgents(live: PushLive, conn: string, b: HxoaHeartbeat): (MappedAgent & { ws: string; stepTitle?: string })[] {
  const toks = [...new Set(b.lanes.map((l) => l.tok))];
  return toks.map((tok) => {
    const lane = latest(b.lanes.filter((l) => l.tok === tok))!;
    const branch = live.branch(conn, tok);
    return {
      tok,
      ws: lane.ws,
      name: lane.label || tok,
      state: laneState(lane),
      ...(lane.step ? { planStep: lane.step.done, planTotal: lane.step.total } : {}),
      ...(lane.stepTitle ? { stepTitle: lane.stepTitle } : {}),
      ...(lane.ckpt ? { ckpt: { ...lane.ckpt, at: new Date(lane.last ?? b.at).toISOString() } } : {}),
      ...(branch ? { branch } : {}),
      ...(lane.last !== undefined ? { last: lane.last } : {}),
    };
  });
}

/**
 * 各台各工作区已有的身份名 (#1613): 建连接令牌挑空名用, 不必每建一把都在 DO 里读整份 /state (hxoad 忙时 6 到 20 秒)。
 * 来源都是 VPS 算好的: 列工作区读到的状态 (Worker 代取), hxoad 推来的令牌事件, 本实例建成的; 只在内存, 实例回收后第一次照旧读 /state。
 */
export class TakenLabels {
  private readonly byConn = new Map<string, Map<string, Set<string>>>();

  /** 读到这台的整份状态: 名单整份换成它。 */
  seed(conn: string, s: Pick<HxoaState, "workspaces">): void {
    this.byConn.set(conn, new Map(s.workspaces.map((w) => [w.id, new Set(w.tokens.map((t) => t.label))])));
  }

  /** 令牌事件: 建了加, 删了减 (hxoad 回收临时连接同样推 deleted); 没读到过这台的不记。 */
  event(conn: string, e: HxoaTokenEvent): void {
    const ws = e.workspace?.id ?? e.token.workspace;
    if (e.event === "created") this.add(conn, ws, e.token.label);
    if (e.event === "deleted") this.byConn.get(conn)?.get(ws)?.delete(e.token.label);
  }

  add(conn: string, ws: string, label: string): void {
    const m = this.byConn.get(conn);
    if (!m) return;
    const set = m.get(ws) ?? new Set<string>();
    m.set(ws, set.add(label));
  }

  /** 这个工作区已有的身份名 (拷贝); 没读到过这台或这个工作区回 null, 调用方照旧读 /state。 */
  get(conn: string, ws: string): Set<string> | null {
    const set = this.byConn.get(conn)?.get(ws);
    return set ? new Set(set) : null;
  }
}

/** 读一台 /state 的结果: 读到的状态, 或没读到的原因 (给离线提示)。 */
export type StateRead = { ok: HxoaState } | { why: string };

// 记号最多管这么久 (#1980), 过了照原路等满一次: 回来了但 /state 慢过短探的那台, 最多晚这么久才认出
export const STATE_DOWN_HOLD_MS = 10 * 60_000;
// 在线 (WS 开着或心跳新鲜) 却等满超时的那台 (#2183): 记号只管这么久, 一台慢机每 5 分钟至多让主 Hub 等满一次
export const STATE_SLOW_HOLD_MS = 5 * 60_000;

export async function within<T>(p: Promise<T>, ms: number, why = `读状态超过 ${ms / 1000} 秒没回`): Promise<{ ok: T } | { why: string }> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<{ why: string }>((ok) => (timer = setTimeout(() => ok({ why }), ms)));
  const got = p.then(
    (v) => ({ ok: v }),
    (e: unknown) => ({ why: e instanceof Error ? e.message : String(e) }),
  );
  return Promise.race([got, late]).finally(() => clearTimeout(timer));
}

/**
 * 读 /state 没读到的机器 (#1980): 接入 id → 时刻, 原因, 是不是等满超时 (slow), 只在 Hub 内存 (重启清空, 第一次照原路等)。
 * 线上一台长期离线时, 列工作区每次在 DO 里干等满 stateMs; 记着它就只短探 probeMs, 没回时提示文字与超时那次一样。
 * 心跳在但 /state 一直超时的那台 (#2183) 等满也只得到 "心跳在按在线算", 和短探没回一样, 所以也短探, 记号只管 STATE_SLOW_HOLD_MS。
 */
export class StateDown {
  private readonly at = new Map<string, { at: number; why: string; slow: boolean }>();

  /** 记号没过期就只等 probe: 不在线的管 STATE_DOWN_HOLD_MS, 在线的只在上次等满超时 (slow) 时管 STATE_SLOW_HOLD_MS; 其余照等 ms。读到清掉记号; 等满 ms 没读到记下, 短探没回不顺延。 */
  async read(conn: string, t: { ms: number; probe: number }, state: (ms: number) => Promise<HxoaState>, online: boolean, now = Date.now()): Promise<StateRead> {
    const d = this.at.get(conn);
    const hold = !d ? 0 : !online ? STATE_DOWN_HOLD_MS : d.slow ? STATE_SLOW_HOLD_MS : 0;
    const held = d && now - d.at < hold && t.probe < t.ms ? d : undefined;
    if (d && !held) this.at.delete(conn);
    const t0 = Date.now();
    const r = held ? await within(state(t.probe), t.probe, held.why) : await within(state(t.ms), t.ms);
    if ("ok" in r) this.at.delete(conn);
    else if (!held) this.at.set(conn, { at: now, why: r.why, slow: Date.now() - t0 >= t.ms * 0.9 });
    return r;
  }
}
