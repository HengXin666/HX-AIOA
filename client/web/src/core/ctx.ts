import {
  PATH_CTX_GRANT_REPLACE,
  type CtxReplaced,
  type ReplaceReq,
  CHAT_SYNC_AVATARS,
  CTX_MENTION_PREFIX,
  CTX_BOTS_FRAME,
  CTX_REACH_FRAME,
  type CtxBotsFrame,
  type CtxReachFrame,
  FEATURED_PRODUCTS,
  ctxRoomKey,
  PATH_CHAT_CTX,
  PATH_CTX_FILTER,
  PATH_CTX_FILTERS,
  PATH_CTX_GRANT,
  PATH_CTX_GRANT_RELEASE,
  PATH_CTX_GRANT_RESET, PATH_CTX_GRANT_RECONNECT, type CtxGrantReconnected,
  PATH_CTX_GRANTS,
  type CtxGrantReleased,
  type TopicAgentRelease,
  type AgentFeatured,
  type AgentTemplate,
  type CtxChatBot,
  type CtxChatBots,
  type CtxPollAgent,
  type CtxFilter,
  type CtxFilters,
  type CtxGrant,
  type CtxGrantCreate,
  type CtxGrantIssued,
  type CtxGrantPatch,
  type CtxGrantReset,
  type CtxGrants,
  type ChatMeta,
} from "@hx-aioa/protocol";
import { useEffect, useSyncExternalStore } from "react";
import { api, authChanged, fill } from "./auth";
import { chats } from "./chats";
import { Emitter } from "./emitter";
import { presence } from "./presence";
import { link } from "./link";
import { botsStale, wakeOnVisible } from "./ctx-fresh";

// 报到帧后等服务端推在读 (#1913) 的时长: 同一入口里推, 通常几十毫秒就到
const PUSH_WAIT_MS = 1_500;

// 外接令牌 (#266) 的账号侧接口: 令牌与过滤器归颁发账号自己管, 群里在读的机器人按群缓存; 类型全用协议的
const DELETE = { method: "DELETE" } as const;
// 在读名单里带 Agent 此刻在做的活 (#807, 进度卡与 hxoa 心跳拼的进度): 打开着的群在页面重画时 (在线状态帧, 新消息, 点开工作中胶囊) 超过这么久就在后台重读, 不另起轮询
const body = (method: "POST" | "PATCH" | "PUT", v: unknown): RequestInit => ({ method, body: JSON.stringify(v) });

// null = 还没读过
export type CtxSnapshot = { grants: CtxGrant[] | null; filters: CtxFilter[] | null; version: number };

class CtxStore {
  readonly changed = new Emitter<void>();
  private snap: CtxSnapshot = { grants: null, filters: null, version: 0 };
  // templates: 本群的任务模板 (#705, 切点 agent.connect.templates); 旧服务端不带时是空, 两端不写模板文本; 没读到时不填, 原因记在 failed, 只是模板切点出错记在 templatesError
  // at: 读到或收到推送的时刻, 早于漏帧时刻 wake 的下次用到时在后台重读 (旧的先留着画); key: 发请求时本群资料的 ctxRoomKey, 键没变的 chat_sync 不重读
  private rooms = new Map<string, Pick<CtxChatBots, "bots" | "polls" | "templatesError"> & { templates?: AgentTemplate[]; at?: number; key?: string }>();
  private failed = new Map<string, string>();
  // 实例设置 connectFeatured (#589), 随本群在读下发; null = 还没读到, 不先按协议默认画 (#603, 同安卓)
  private shown: AgentFeatured | null = null;
  private loading = new Set<string>();
  private started = false;
  // 可能漏过推帧的最近时刻 (#23111): 在它之前读到的在读下次用到时重读一次
  private wake = 0;
  private hiddenAt: number | undefined;
  private dropped = false;

  snapshot = (): CtxSnapshot => this.snap;

  async loadGrants(): Promise<CtxGrant[]> {
    const grants = (await api<CtxGrants>(PATH_CTX_GRANTS)).grants ?? [];
    this.set({ grants });
    return grants;
  }

  /** 颁发: 明文令牌与接入语只在返回值里出现一次, 不进状态。 */
  async issue(req: CtxGrantCreate): Promise<CtxGrantIssued> {
    const r = await api<CtxGrantIssued>(PATH_CTX_GRANTS, body("POST", req));
    this.set({ grants: [...(this.snap.grants ?? []), r.grant] });
    return r;
  }

  async patchGrant(id: string, p: CtxGrantPatch): Promise<CtxGrant> {
    const { grant } = await api<{ grant: CtxGrant }>(fill(PATH_CTX_GRANT, id), body("PATCH", p));
    this.set({ grants: (this.snap.grants ?? []).map((g) => (g.id === id ? grant : g)) });
    return grant;
  }

  /** 群资料里管理已接入的 Agent (#641): 改回复归档或接的账号, 本群在读缓存跟着换。 */
  /** 桥接 Agent 重置 (#811): 新开对话重发接入语, 本地令牌表换成新的; 群里在读名单的目标跟着换。 */
  async resetBot(channel: string, id: string): Promise<CtxGrant> {
    const { grant } = await api<CtxGrantReset>(fill(PATH_CTX_GRANT_RESET, id), body("POST", {}));
    this.set({ grants: (this.snap.grants ?? []).map((g) => (g.id === id ? grant : g)) });
    this.rooms.delete(channel);
    return grant;
  }

  /** 无损替换 (#2153): 每一步都回进度; 切换了, 撤回了或收尾了重读本群在读名单 (目标与产品跟着换)。 */
  async replaceBot(channel: string, id: string, req: ReplaceReq): Promise<CtxReplaced> {
    const out = await api<CtxReplaced>(fill(PATH_CTX_GRANT_REPLACE, id), body("POST", req));
    if (out.grant) this.set({ grants: (this.snap.grants ?? []).map((g) => (g.id === id ? out.grant! : g)) });
    if (out.replace && out.replace.phase !== "joining" && out.replace.phase !== "holding") this.rooms.delete(channel), this.chatBots(channel);
    return out;
  }

  /** 结议题时议题里的 Agent (#881): 一起删除, 或回到群里 (同一令牌, 范围放宽到群); 本群在读名单重读。 */
  async releaseBot(channel: string, id: string, action: TopicAgentRelease): Promise<void> {
    await api<CtxGrantReleased>(fill(PATH_CTX_GRANT_RELEASE, id), body("POST", { action }));
    const grants = this.snap.grants ?? [];
    this.set({ grants: action === "revoke" ? grants.filter((g) => g.id !== id) : grants.map((g) => (g.id === id && g.scope.kind === "room" ? { ...g, scope: { kind: "room", channel: g.scope.channel } } : g)) });
    this.rooms.delete(channel);
    this.chatBots(channel);
  }

  async patchBot(channel: string, id: string, p: CtxGrantPatch): Promise<void> {
    await this.patchGrant(id, p);
    // 头像由服务端解析 (#711), 显示名由服务端消歧 (#757): 换了重读本群在读拿新的 face 与 name
    if (p.avatar !== undefined || p.name !== undefined) this.rooms.delete(channel);
    const room = this.rooms.get(channel);
    if (room) {
      const botId = `${CTX_MENTION_PREFIX}${id}`;
      this.rooms.set(channel, {
        ...room,
        bots: room.bots.map((b) => {
          if (b.id !== botId) return b;
          const next = { ...b };
          if (p.archive !== undefined) next.archive = p.archive;
          if (p.feed !== undefined) next.feed = p.feed;
          if (p.target !== undefined) {
            if (p.target === null) delete next.target;
            else next.target = p.target;
          }
          return next;
        }),
      });
    }
    this.set({});
  }

  /** 取消重开 (#1821): 连不上工作区的桥接 Agent 收回旧令牌, 同一网关 Agent 按原群 / 议题 / 名字带工作区重新接; 议题开着, 群里待命都行。 */
  async reconnectBot(channel: string, id: string): Promise<CtxGrantReconnected> {
    const r = await api<CtxGrantReconnected>(fill(PATH_CTX_GRANT_RECONNECT, id), body("POST", {}));
    this.set({ grants: [...(this.snap.grants ?? []).filter((g) => g.id !== id), r.grant] });
    this.rooms.delete(channel);
    void this.loadBots(channel, true);
    return r;
  }

  async revoke(id: string): Promise<void> {
    await api(fill(PATH_CTX_GRANT, id), DELETE);
    this.set({ grants: (this.snap.grants ?? []).filter((g) => g.id !== id) });
  }

  async loadFilters(): Promise<CtxFilter[]> {
    const filters = (await api<CtxFilters>(PATH_CTX_FILTERS)).filters ?? [];
    this.set({ filters });
    return filters;
  }

  /** 整体写入 (新建与修改同一个接口)。 */
  async putFilter(f: CtxFilter): Promise<CtxFilter> {
    const { filter } = await api<{ filter: CtxFilter }>(fill(PATH_CTX_FILTER, f.id), body("PUT", f));
    const rest = (this.snap.filters ?? []).filter((x) => x.id !== f.id);
    this.set({ filters: [...rest, filter] });
    return filter;
  }

  /** 还被令牌引用时服务端 409, 错误原样抛出。 */
  async dropFilter(id: string): Promise<void> {
    await api(fill(PATH_CTX_FILTER, id), DELETE);
    this.set({ filters: (this.snap.filters ?? []).filter((x) => x.id !== id) });
  }

  /** 本群在读的外接机器人; undefined = 正在读, 读完发 changed。 */
  chatBots(channel: string): CtxChatBot[] | undefined {
    this.start();
    const room = this.rooms.get(channel);
    const stale = !room || (botsStale(room.at, this.wake, true) && document.visibilityState === "visible");
    if (stale && !this.loading.has(channel)) void this.loadBots(channel);
    return room?.bots;
  }

  /** 本群定时巡群的只读名单 (#601), 与在读一起读。 */
  chatPolls(channel: string): CtxPollAgent[] | undefined {
    this.chatBots(channel);
    return this.rooms.get(channel)?.polls;
  }

  /** 本群接入弹窗的任务模板 (#705), 与在读一起读; list 为 undefined 且没有 error 是正在读。 */
  chatTemplates(channel: string): { list?: AgentTemplate[]; error?: string } {
    this.chatBots(channel);
    const room = this.rooms.get(channel);
    const error = this.failed.get(channel) ?? room?.templatesError;
    return error === undefined ? { list: room?.templates } : { error };
  }

  /** 本群在读没读到时重读 (模板区的重试); 已读到的单独展示产品留着, 产品区不跟着回到在读。 */
  retryRoom(channel: string): void {
    this.failed.delete(channel);
    this.rooms.delete(channel);
    this.set({});
  }

  featured(): AgentFeatured | null {
    return this.shown;
  }

  /** 假数据与测试直接塞一份。 */
  seedBots(channel: string, bots: CtxChatBot[], polls: CtxPollAgent[] = []): void {
    this.rooms.set(channel, { bots, polls, templates: [] });
    this.set({});
  }

  /** 群资料里结束我接入的 Agent: 吊销令牌并从本群在读里去掉。 */
  async dropBot(channel: string, id: string): Promise<void> {
    await this.revoke(id);
    const room = this.rooms.get(channel);
    if (room) this.rooms.set(channel, { ...room, bots: room.bots.filter((b) => b.id !== `${CTX_MENTION_PREFIX}${id}`) });
    presence.drop(channel, `${CTX_MENTION_PREFIX}${id}`);
    this.set({});
  }

  /** 右栏开着时重读本群在读 (#861 网关连通): 读到才换, 失败留着旧的。 */
  refreshBots(channel: string): void {
    if (this.rooms.has(channel) && !this.loading.has(channel)) void this.loadBots(channel, true);
  }

  private async loadBots(channel: string, keep = false): Promise<void> {
    this.loading.add(channel);
    const key = ctxRoomKey(chats.meta(channel));
    try {
      const r = await api<CtxChatBots>(fill(PATH_CHAT_CTX, channel));
      this.rooms.set(channel, { bots: r?.bots ?? [], polls: r?.polls ?? [], templates: r?.templates ?? [], ...(r?.templatesError ? { templatesError: r.templatesError } : {}), at: Date.now(), key });
      this.failed.delete(channel);
      // 旧服务端不带 featured 时按协议默认, 同安卓 CtxJson.featured
      this.shown = r?.featured ?? FEATURED_PRODUCTS;
    } catch (e) {
      // 后台重读失败: 留着上次读到的
      const had = this.rooms.get(channel);
      if (had?.at !== undefined || (keep && had)) return void this.rooms.set(channel, { ...had, at: Date.now() });
      this.rooms.set(channel, { bots: [], polls: [] });
      this.failed.set(channel, e instanceof Error ? e.message : String(e));
      // 读不到时单独展示的产品只剩 其他, 同安卓; 不留在读的转圈
      this.shown ??= { local: [], cloud: [] };
    } finally {
      this.loading.delete(channel);
      this.set({});
    }
  }

  // 各群最近一次收到 ctx_bots 推送的序号 (#1913): 报到后等推送用
  private pushes = new Map<string, number>();
  private pushN = 0;

  private pushed(f: CtxBotsFrame): void {
    if (typeof f.channel !== "string" || !f.view) return;
    const v = f.view;
    this.rooms.set(f.channel, { bots: v.bots ?? [], polls: v.polls ?? [], templates: v.templates ?? [], ...(v.templatesError ? { templatesError: v.templatesError } : {}), at: Date.now(), key: ctxRoomKey(chats.meta(f.channel)) });
    this.failed.delete(f.channel);
    this.shown = v.featured ?? this.shown ?? FEATURED_PRODUCTS;
    this.pushes.set(f.channel, ++this.pushN);
    this.set({});
  }

  private joined(channel: string): void {
    const was = this.pushes.get(channel);
    setTimeout(() => {
      if (this.pushes.get(channel) !== was) return;
      this.rooms.delete(channel);
      this.set({});
    }, PUSH_WAIT_MS);
  }

  // 群资料变了 (成员, 群外接开关, 移出) 就丢掉这个群的缓存; 不带 channel 的帧全丢
  private start(): void {
    if (this.started) return;
    this.started = true;
    link.frames.on((f) => {
      // 网关连通变了 (#1719): 只换那一个 Agent 的 reach, 不重读
      if (f.t === CTX_REACH_FRAME) return this.reach(f as unknown as CtxReachFrame);
      // 在读变了 (#1913 派活, 报到, 收回): 服务端推了这个人视图的整份在读, 就地换, 不再重读
      if (f.t === CTX_BOTS_FRAME) return this.pushed(f as unknown as CtxBotsFrame);
      // 有 Agent 刚接入 (#534): 新服务端随后推 ctx_bots (#1913), 等一小会没推来 (旧服务端) 再重读这个群的在读
      if (f.t === "agent_joined" && typeof f.channel === "string") return this.joined(f.channel);
      // 定时巡群的头像是发送者头像 (#711): 换了就重读各群在读, face 跟着换
      // 头像统一 (#2123): 任何对象换了头像 / 默认包, 服务端推 avatars, 在读里的 face.shown 跟着换
      if (f.t === "chat_sync" && (f.topic === "senders" || f.topic === CHAT_SYNC_AVATARS)) {
        this.rooms.clear();
        return this.set({});
      }
      if (f.t !== "chat_sync" || f.topic !== "chats") return;
      // 定时巡群记账 (游标, lastRun) 也推 chat_sync, 在读结果没变就不重读 (#1471)
      if (typeof f.channel === "string" && f.chat && !f.bots && this.rooms.get(f.channel)?.key === ctxRoomKey(f.chat as ChatMeta)) return;
      if (typeof f.channel === "string") this.rooms.delete(f.channel);
      else this.rooms.clear();
      this.set({});
    });
    // 在读的变化都推帧, 不按时间重读 (#23111); 只在可能漏帧后 (后台满一分钟回前台, 断线重连) 用到时重读一次
    link.states.on((st) => {
      if (st === "offline") this.dropped = true;
      else if (st === "online" && this.dropped) {
        this.dropped = false;
        this.mark(Date.now());
      }
    });
    document.addEventListener("visibilitychange", () => {
      const now = Date.now();
      if (document.visibilityState !== "visible") return void (this.hiddenAt ??= now);
      const wake = wakeOnVisible(this.hiddenAt, now, this.wake);
      this.hiddenAt = undefined;
      if (wake !== this.wake) this.mark(wake);
    });
    authChanged.on(() => {
      this.rooms.clear();
      this.shown = null;
      this.snap = { grants: null, filters: null, version: this.snap.version + 1 };
      this.changed.emit();
    });
  }

  private mark(at: number): void {
    this.wake = at;
    this.set({});
  }

  private reach(f: CtxReachFrame): void {
    const room = this.rooms.get(f.channel);
    if (!room?.bots.some((b) => b.id === f.bot)) return;
    this.rooms.set(f.channel, { ...room, bots: room.bots.map((b) => (b.id === f.bot ? { ...b, reach: f.reach } : b)) });
    this.set({});
  }

  private set(p: Partial<Omit<CtxSnapshot, "version">>): void {
    this.snap = { ...this.snap, ...p, version: this.snap.version + 1 };
    this.changed.emit();
  }
}

export const ctx = new CtxStore();
export const useCtxSnap = () => useSyncExternalStore((fn) => ctx.changed.on(fn), ctx.snapshot);

/** 自己颁发的令牌 (含已过期); 首次用时读一次。 */
export function useCtxGrants(): CtxGrant[] | null {
  const { grants } = useCtxSnap();
  useEffect(() => {
    if (grants === null) void ctx.loadGrants().catch(() => undefined);
  }, [grants]);
  return grants;
}

export function useCtxFilters(): CtxFilter[] | null {
  const { filters } = useCtxSnap();
  useEffect(() => {
    if (filters === null) void ctx.loadFilters().catch(() => undefined);
  }, [filters]);
  return filters;
}

/** 接入弹窗的任务模板 (#705, 随本群在读一起读): list 为 undefined 时在读或出错 (error 是原因), retry 重读。 */
export function useTemplates(channel: string): { list?: AgentTemplate[]; error?: string; retry: () => void } {
  useCtxSnap();
  return { ...ctx.chatTemplates(channel), retry: () => ctx.retryRoom(channel) };
}

/** 接入弹窗与 Agent 头像单独展示的产品 (实例设置, 随本群在读一起读); null = 还没读到。 */
export function useFeatured(channel: string): AgentFeatured | null {
  useCtxSnap();
  ctx.chatBots(channel);
  return ctx.featured();
}

/** 本群在读的外接机器人 (在读提示列全部, @ 选择器只列 canMention)。 */
export function useChatBots(channel: string): CtxChatBot[] | undefined {
  useCtxSnap();
  return ctx.chatBots(channel);
}

/** 本群定时巡群的只读名单 (#601): 成员拿不到 ChatMeta.agents, 用它列; 状态另看 presence。 */
export function useChatPolls(channel: string): CtxPollAgent[] | undefined {
  useCtxSnap();
  return ctx.chatPolls(channel);
}
