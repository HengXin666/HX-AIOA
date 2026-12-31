import { acceptWs, ERR_WS_NOT_MAIN, isMainHub } from "./bus/hub-bus";
import { Drive } from "./files/drive";
import { Migrator } from "./files/migrate";
import { storageOf } from "./files/storage";
import { FileStore } from "./files/store";
import { mailBatchIn, mailInRpc } from "./mail/ingest";
import { Market, marketToken } from "./plugins/market";
import { attachPlugins } from "./plugins/sdk/attach";
import { attClient, clientOfAtt } from "./plugins/client";
import { spacesOf } from "./plugins/widgets";
import { TranslateStore } from "./translate/store";
import { applyDefaultOn, forgetAccount, pluginParts, retireDev } from "./plugins/seed";
import { runTimer } from "./timer-jobs";
import { DurableObject } from "cloudflare:workers";
import { capOf } from "./plugins/caps";
import type { WatchOp } from "./hxoa/watch-core";
import {
  ACCESS_PREFIX,
  CAP_WORKSPACE_LINK,
  ANDROID_DEVICE_PREFIX,
  FS_FRAME_PREFIX,
  DK_FRAME_PREFIX,
  type DkFrame,
  TERM_FRAME_PREFIX,
  PING_TEXT,
  PONG_TEXT,
  PROBE_DEVICE_PREFIX,
  PROTOCOL_VERSION,
  QUERY_DEVICE,
  QUERY_ROLE,
  QUERY_SINCE, QUERY_QUIET,
  STREAM_PATH,
  STREAM_ROLES,
  parseClientFrame,
  parseStreamFrame,
  type ClientFrame,
  type FsFrame,
  type MailBatchReply, type MailHoldItem, type MailInReply,
  type MailInput,
  type TermFrame,
  type StreamClientFrame,
  type StreamRole,
  type UserPublic,
} from "@hx-aioa/protocol";
import { handleAccounts } from "./accounts/api";
import { HEADER_INTERNAL_USER, KICK_CODE, KICK_REASON, SESSION_TAG_PREFIX } from "./accounts/constants";
import { Accounts, type Session } from "./accounts/service";
import { verifyPassword } from "./accounts/crypto";
import { credentialOf } from "./auth";
import { AgentService } from "./agents";
import { ctxParts, handleHttp, isCtxSocket, isCtxWs, principalOf } from "./api";
import { warmBridge } from "./ctx/bridge-sync";
import { blocked, compatFor } from "./compat";
import { Config } from "./config";
import {
  ABNORMAL_CLOSE,
  CODE_BAD_REQUEST,
  CODE_FORBIDDEN,
  CODE_UNAUTHORIZED,
  ERR_BAD_FRAME,
  ERR_FORBIDDEN,
  ERR_UNAUTHORIZED,
  HISTORY_DEFAULT_LIMIT,
  HISTORY_MAX_LIMIT,
  KEY_PUSH_TOKEN,
  NORMAL_CLOSE,
  NO_STATUS_CLOSE,
  OVERVIEW_SCAN,
  OWNER_ID,
  PROTO_LEGACY,
  PROTO_V1,
  UNKNOWN_DEVICE,
  BG_DEVICE_PREFIX,
} from "./constants";
import { type Core, type Principal, allowed } from "./core";
import { publicPage } from "./join-page";
import { authorOf, ownerFeed, ownerHides } from "./room-access";
import { chatSend } from "./chat-send";
import type { Env } from "./env";
import { halfHourly, heatmapDaily, majorRemind } from "./cron";
import { onlineChanged, onlineSnapshot } from "./online";
import { agentsAfter, releaseWs, requestAfter } from "./hub-release";
import { buildOverview } from "./group";
import { ChatStore } from "./chat-store";
import { ApiFail, fail } from "./http";
import { EvStore } from "./store-ev";
import { MetricRouter } from "./metrics";
import { probeFrame } from "./probe-frames";
import { Pipeline } from "./pipeline";
import { Registry } from "./registry";
import { SenderStore } from "./senders";
import { type Attachment, Sockets, aidOf, attOf, foregroundOn, sendFrame, toMsgFrame } from "./sockets";
import { EventStore, groupOf, pagesEdge, repliesEdge, runsEdge, tailEdge, topicEdge } from "./store";
import { RoomStore } from "./rooms";
import { profileChanged } from "./api-rooms";
import { chatBacklog, chatCompat, chatConnected, liveSnapshot, mayListen, typingFrom } from "./api-presence";
import { Presence } from "./presence";
import { memberKey } from "./member";
import { Spaces } from "./spaces";
import { TaskStore } from "./taskstore";
import { Terminals } from "./terminal";
import { termAudit } from "./term-audit";
import { agentGuiOf, isAgFrame } from "./agent-gui";
import { Timers } from "./timers";
import { WebPush } from "./webpush/service";
import { WebPushStore } from "./webpush/store";
import { SqlMeter, type SqlMeterReport, whoOfAttachment } from "./sql-meter";
import { schemaVer, settleSchema } from "./schema-ver";
import { ensureChannel } from "./chat-ids";
import { UpgradeGuard } from "./upgrade/guard";
import { MIGRATIONS, initSchema } from "./startup-migrations";
import { homeOrphans, wireHomes } from "./projects/home";
import { projectParts, wireProjects } from "./projects/wire";

// 单实例消息中枢 (多账号落地后即每用户一个), 只用休眠 API, 空闲时不计运行时长
export class Hub extends DurableObject<Env> {
  private readonly core: Core;
  private readonly timers: Timers;
  private readonly storage: DurableObjectStorage; // 计量包在 schemaVer 外面 (#1342), pragma 缓存读写也计数
  private accounts?: Accounts;
  private owner?: string | undefined;
  readonly meter = new SqlMeter(); // #169: 读写都走计量过的存储 (meter.store), 入口由 index.ts 的 meterHub 标记

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // #1174 判列缓存存 schema_ver, 稳定结果按部署版本作废 (#1401); 子号 Hub 计量边缘缓存按实例分开 (#1165)
    const storage = (this.storage = schemaVer(this.meter.wrap(ctx.storage, isMainHub(ctx, env) ? "" : ctx.id.toString(), env.METER_TAPE), env.CF_VERSION_METADATA?.id, true, () => this.meter.current()));
    const sql = storage.sql;
    const every = () => this.ctx.getWebSockets();
    // 子号的连接只收群消息, 探针, 指标, 终端都看不到
    const all = () => every().filter((ws) => !attOf(ws).member);
    const store = new EvStore(new EventStore(sql, (fn) => storage.transactionSync(fn), tailEdge(ctx.id.toString()), runsEdge(ctx.id.toString()), { replies: repliesEdge(ctx.id.toString()), pages: pagesEdge(ctx.id.toString()) }), () => this.core); // 存储只经 store.ev.* 切点 (#1640)
    const config = new Config(storage);
    const metrics = new MetricRouter(all, sql);
    const rooms = new RoomStore(sql, () => this.core.users.ownerId());
    const sockets = new Sockets(
      every,
      (ev) => {
        const grp = groupOf(ev);
        return new Set(grp ? rooms.members(grp).map((m) => m.member) : []);
      },
      (grp) => ownerHides(this.core, grp),
    );
    (this.timers = new Timers(storage)).run = (name) => runTimer(this.core, name).catch((e: unknown) => console.error("定时任务失败:", name, e)); // 当场处理 (#22729) 记在触发它的入口名下, 不改名
    const files = new FileStore(sql, env.FILES, Drive.from(env));
    const pipeline = new Pipeline(env, storage, store, config, metrics, sockets, this.timers, files, new SenderStore(sql));
    const spaces = new Spaces(storage);
    const agents = new AgentService(new TaskStore(sql), sockets, pipeline, this.timers, spaces, async (id) => (await store.get(id))?.channel);
    const registry = new Registry(sql, (id) => this.core.ctx.stream.keyGone(id));
    const terms = new Terminals(all, () => env.TOKEN_SECRET || env.AUTH_TOKEN, (text, loud) => termAudit(this.core, text, loud));
    const checkPassword = async (id: string, pw: string) => verifyPassword(pw, this.acct().dir.passOf(id) ?? "");
    const users = {
      get: (id: string) => this.acct().dir.user(id),
      find: (ref: string) => this.acct().dir.find(ref),
      // 主人建好后不会变 (改不了角色), 记住它; 门控每次都要, 不能每次扫账号表 (#176)
      ownerId: () => (this.owner ??= this.acct().dir.owner()?.id) ?? OWNER_ID,
      seen: (id: string) => this.acct().dir.lastSeen(id), list: () => this.acct().dir.users(),
    };
    const chats = new ChatStore(sql, () => users.ownerId());
    store.topicStat = chats.topics.useEdge(topicEdge(ctx.id.toString())); // 议题汇总随入库写 (#1435), 读缓存跨冷唤醒存边缘 (#23965)
    const presence = new Presence(sockets, chats, rooms, () => this.core?.ctx);
    const parts = pluginParts(sql, () => users.ownerId(), () => users.list().map((u) => u.id), { db: env.TEMP_MAIL_DB, hub: isMainHub(ctx, env) ? "" : ctx.id.toString() }); // #1438 声明存 D1 的插件数据按实例分
    const webpush = new WebPush(env, new WebPushStore(sql), (d) => foregroundOn(every(), d), () => users.ownerId()); // Web Push 只发给没有前台长连接的浏览器设备
    pipeline.webpush = webpush;
    pipeline.channelOf = (name) => ensureChannel(chats, name);
    const agentGui = agentGuiOf(sql, all, (f) => sockets.toV1Clients(f), pipeline, metrics);
    this.core = { env, store, presence, registry, config, prompts: config.prompts, pipeline, agents, metrics, sockets, spaces, chats, rooms, ...projectParts(sql, storage, () => this.core, () => users.ownerId(), pipeline), ...ctxParts(sql, ctx, () => this.core, pipeline, this.timers, () => this.acct(), isMainHub(ctx, env) ? env.WORKFLOW_DB : undefined), webpush, files, migrator: new Migrator(storage, files, this.timers), upgrade: new UpgradeGuard(storage, env.CF_VERSION_METADATA?.id ?? "", () => every().length, (why) => ctx.abort(why)), ...parts, tr: new TranslateStore(sql), l2a: attachPlugins(pipeline, env, sql, storage, this.timers, () => this.core, parts.pdata.booting()), market: new Market(env.PLUGIN_MARKET, sql, () => marketToken(this.core)), users, terms, agentGui, checkPassword, dbSize: () => sql.databaseSize, meter: this.meter };
    wireHomes(this.core);
    sockets.onTouched = (room, ev) => this.core.ctx.stream.touched(room, ev); // hxoad 读副本 (#1409, #1680): 已有消息的正文改了, 按 seq 与议题作废
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING_TEXT, PONG_TEXT));
    void ctx.blockConcurrencyWhile(() => Promise.all([parts.pdata.load().then(() => this.core.upgrade.boot(MIGRATIONS(this.core, sql, (fn) => storage.transactionSync(fn), () => this.acct()))).then(() => this.core.prompts.load(this.core)).then(() => warmBridge(this.core)).then(() => (this.core.kernel.warm(), this.core.upgrade.writable(() => initSchema(this.core, sql, (fn) => storage.transactionSync(fn))))), this.core.ctx.store.warmLast(ctx.id.toString())]).then(() => settleSchema(storage))); // 插件数据先从 D1 装进内存 (#1438), 书签, 数据版本闸门与迁移 (#2460) 与插件启动都在它之后, 桥接叠层 (#1648) 经插件从 VPS 拉回; init 跑完一次落库 schema_ver (#1598); 内核也在 init 里装好, 结果随这次落库, 冷唤醒不再懒加载读库 (#1656); 懒建的表也在这里第一次建 (#1751)
  }

  // 长连接上的人: 主人或子号; 子号查不到账号时当成没有任何群的成员
  private principalOf(att: Attachment): Principal | null {
    if (!att.member || !att.uid) return { owner: true };
    const user = this.core.users.get(att.uid);
    if (!user) return null;
    return { owner: false, key: memberKey(user), member: { user, session: "" } };
  }

  // RPC (主 Hub 的 ctx cf, #1165): 本实例的 SQL 计量, 主 Hub 合并子号 Hub 的
  async meterReport(prev: boolean): Promise<SqlMeterReport> {
    return this.meter.report(Date.now(), prev);
  }

  // RPC (Worker): R2 写完后回报实际大小; 登记已被删掉时返回 false, Worker 会删掉刚写的对象
  async fileDone(id: string, size: number, ext?: string, meta?: Parameters<FileStore["done"]>[3]): Promise<boolean> {
    return this.core.files.done(id, size, ext, meta);
  }

  // RPC (每天的清理 cron): 删掉传了没发出去的文件; 开了冷迁移且没有任务在跑时, 开一轮冷迁移
  async fileSweep(): Promise<number> {
    const n = await this.core.files.sweep();
    const s = storageOf(await this.core.config.settings());
    if (s.coldDays > 0 && this.core.files.ready("cfd") && this.core.files.ready("r2")) {
      const r = await this.core.migrator.start("cfd", true, s);
      if (typeof r !== "string") console.log("冷迁移:", r.left, "个");
    }
    return n;
  }

  // RPC (Worker 的 email 入口): 解析好的一封, 经 hxoad 合批不成时的原路 (按 key 去重, ask 时回直连地址); mailBatch 是 hxoad 合批后领头交来的一批 (#2021)
  async mailIn(input: MailInput, opt: { key?: string; ask?: boolean } = {}): Promise<MailInReply> { return mailInRpc(this.core, input, opt); }
  async mailBatch(items: MailHoldItem[]): Promise<MailBatchReply> { return mailBatchIn(this.core, items, "cf"); }

  // RPC (每天的清理 cron): 提交热力图累计与各插件的 daily (邮件索引对账在邮件插件里), 大更新提醒, 删掉过期的外接令牌与过期的登录 IP, 没位置的群收进我的项目 (从每次唤醒挪来, #1000)
  async mailPrune(): Promise<number> {
    await this.core.ctx.prune().catch((e) => console.error("清理过期外接令牌失败:", e));
    this.acct().pruneTrusted();
    await heatmapDaily(this.core, this.storage).catch((e) => console.error("提交热力图累计失败:", e));
    return majorRemind(this.core).catch((e) => console.error("大更新提醒失败:", e)).then(() => (homeOrphans(this.core), 0));
  }

  // 主 Hub 才有账号目录; 子号 DO 只收主 Hub 转发来的请求
  private acct(): Accounts {
    if (!this.accounts) {
      this.accounts = new Accounts(this.storage.sql, this.env, (u, ids) => this.kickUser(u, ids));
      wireProjects(this.accounts, this.core, this.storage.sql, (fn) => this.storage.transactionSync(fn));
      this.accounts.onDelete = (uid) => (this.core.rooms.forget(uid), this.core.projects.forget(uid), this.core.chats.reads.forget(uid), void this.core.chats.signals.forget(this.core, uid).catch(() => undefined), this.core.chats.forgetFavorites(uid), this.core.webpush.store.forget(uid));
      this.accounts.onProfile = (uid) => profileChanged(this.core, uid);
      this.accounts.onRetire = (uid) => retireDev(this.core, uid);
      this.accounts.onForget = (uid) => forgetAccount(this.core, uid);
      this.accounts.onCreate = (uid) => (this.core.projects.joinNovice(uid), applyDefaultOn(this.core, [uid]));
    }
    return this.accounts;
  }

  // 子号早已连主 Hub (#204); 旧的子号 DO 上的长连接每次部署都已断开, 不再为踢人去唤醒它 (#1472: 冷唤醒要跑整套启动与一次性迁移)
  private async kickUser(_user: UserPublic, ids: string[]): Promise<void> {
    await this.kick(ids);
  }

  // RPC: 断开这些会话的长连接
  async kick(ids: string[]): Promise<void> {
    for (const id of ids) {
      for (const ws of this.ctx.getWebSockets(SESSION_TAG_PREFIX + id)) {
        this.core.sockets.reset(ws);
        try {
          sendFrame(ws, { t: "err", code: CODE_UNAUTHORIZED, text: KICK_REASON });
          ws.close(KICK_CODE, KICK_REASON);
        } catch {
          // 已关闭
        }
      }
    }
  }

  // RPC: 删号时清空该用户 DO 的全部数据
  async wipe(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(KICK_CODE, KICK_REASON);
      } catch {
        // 已关闭
      }
    }
    await this.storage.deleteAlarm();
    await Promise.all([this.storage.deleteAll().then(() => this.core.files.forget()), this.core.pdata.wipe()]);
  }

  private async preAuth(req: Request, url: URL): Promise<Response | Principal | undefined> {
    const internal = req.headers.get(HEADER_INTERNAL_USER);
    if (internal) {
      const s = JSON.parse(decodeURIComponent(internal)) as Session;
      return { owner: true, user: s.user, session: s.session };
    }
    const acct = await handleAccounts(this.acct(), req, url, this.env.AUTH_TOKEN);
    if (acct) return acct;
    const cred = credentialOf(req, url);
    if (!cred.startsWith(ACCESS_PREFIX)) return undefined;
    const s = await this.acct().resolve(cred);
    if (!s) return fail(401, ERR_UNAUTHORIZED, CODE_UNAUTHORIZED);
    // 子号与主人共用这一个库, 只能进自己所在的多人群
    if (s.user.role !== "owner") return { owner: false, key: memberKey(s.user), member: { user: s.user, session: s.session } };
    return { owner: true, user: s.user, session: s.session };
  }

  // 每次事件末重算人员池镜像, 变了才推给读副本 (#1803)
  override fetch(req: Request): Promise<Response> {
    return this.serve(req).finally(() => requestAfter(this.core, this.timers));
  }
  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    return this.onMessage(ws, data).finally(() => requestAfter(this.core, this.timers));
  }

  private async serve(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const page = await publicPage(this.core, req, url);
    if (page) return page;
    let pre: Principal | undefined;
    try {
      const r = await this.preAuth(req, url);
      if (r instanceof Response) return r;
      pre = r;
    } catch (e) {
      if (e instanceof ApiFail) return fail(e.status, e.message, e.code);
      throw e;
    }
    if (req.headers.get("Upgrade") !== "websocket" || isCtxWs(url)) return handleHttp(this.core, req, pre);
    const who = pre ?? (await principalOf(this.core, req, url));
    if (!who) return fail(401, ERR_UNAUTHORIZED, CODE_UNAUTHORIZED);
    const v1 = url.pathname === STREAM_PATH;
    const device = url.searchParams.get(QUERY_DEVICE) || UNKNOWN_DEVICE;
    const roleRaw = url.searchParams.get(QUERY_ROLE) ?? (device.startsWith(PROBE_DEVICE_PREFIX) ? "probe" : "client");
    const role = (STREAM_ROLES as readonly string[]).includes(roleRaw) ? (roleRaw as StreamRole) : null;
    if (!role || !this.mayConnect(who, role, device)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
    const deny = blocked(url);
    if (deny) return deny;

    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    const session = who.owner ? who.session : who.member?.session;
    if (!acceptWs(this.ctx, server, session ? [device, SESSION_TAG_PREFIX + session] : [device])) return fail(403, ERR_WS_NOT_MAIN, CODE_FORBIDDEN);
    const att: Attachment = { device, proto: v1 ? PROTO_V1 : PROTO_LEGACY, role };
    if (!who.owner) att.keyId = who.key.id;
    if (role === "probe") att.shell = allowed(who, "probe:shell");
    if (role === "probe" && allowed(who, "probe:agent")) att.agent = true;
    const uid = role === "client" ? authorOf(this.core, who) : undefined;
    if (uid) att.uid = uid;
    if (!who.owner && who.member) att.member = true;
    if (device.startsWith(BG_DEVICE_PREFIX)) Object.assign(att, { bg: true }, url.searchParams.get(QUERY_QUIET) === "1" ? { quiet: true } : {});
    Object.assign(att, attClient(url));
    server.serializeAttachment(att);
    this.core.sockets.reset();

    const head = await this.core.store.head();
    const user = who.owner ? who.user : who.member?.user;
    const listen = role === "chat" ? chatConnected(this.core, server, att, who, req) : undefined;
    const me = { ...(user ? { user, session } : {}), ...(uid ? { uid } : {}), ...(listen ? { me: listen } : {}) };
    const since = Number(url.searchParams.get(QUERY_SINCE) ?? Number.NaN);
    const floor = await this.core.store.floor();
    // 断线期间有墓碑被清理: 让客户端丢掉 floor 之前的缓存, 补拉改为最近一批
    const resync = Number.isFinite(since) && since > 0 && since < floor;
    const compat = role === "chat" ? chatCompat(url) : compatFor(url);
    if (v1) sendFrame(server, { t: "welcome", head, v: PROTOCOL_VERSION, now: Date.now(), role, ...me, ...(resync ? { resync, floor } : {}), ...(compat ? { compat } : {}) });
    else sendFrame(server, { t: "welcome", head });
    if (listen) {
      await chatBacklog(this.core, server, who, since);
      this.core.presence.listenerChanged(listen.reads);
    }
    if (role !== "client") return new Response(null, { status: 101, webSocket: client });
    if (v1 && uid && !att.bg) await this.core.projectFeed.sendFull(server, uid);
    if (!att.bg) liveSnapshot(this.core, server, uid, att.member ? (ch) => !!uid && !!this.core.rooms.member(ch, uid) : undefined);
    // 真人在线只走长连接帧 (#139): 先给自己一帧全量, 再告诉同群的人我上线了
    if (!att.bg && uid && v1) {
      sendFrame(server, onlineSnapshot(this.core, uid));
      onlineChanged(this.core, uid, true);
    }
    if (att.member) {
      if (uid && Number.isFinite(since)) {
        const grps = this.core.rooms.roomsOf(uid).map((m) => m.grp);
        const evs = resync ? await this.core.store.recentIn(grps, HISTORY_MAX_LIMIT) : await this.core.store.withCards(await this.core.store.sinceIn(grps, since, HISTORY_MAX_LIMIT), since, grps);
        for (const ev of evs) sendFrame(server, { t: "ev", ev });
      }
      if (v1 && uid) for (const space of await spacesOf(this.core, uid, false, clientOfAtt(att))) sendFrame(server, { t: "space_update", id: space.id, space });
      return new Response(null, { status: 101, webSocket: client });
    }
    sendFrame(server, this.core.metrics.probes());
    // 装过的主机 (含离线) 一连上就给, 总览不必等到有在线探针才看得到它们
    sendFrame(server, this.core.metrics.hostsFrame());
    if (v1) sendFrame(server, { t: "agents", agents: this.core.agents.statuses() });
    if (v1) sendFrame(server, this.core.agentGui.welcomeFrame());
    // 插件工作台按端给 (#156), 组件空间只给启用了的账号 (#200); 子号的在上面
    if (v1) for (const space of await spacesOf(this.core, uid ?? this.core.users.ownerId(), true, clientOfAtt(att))) sendFrame(server, { t: "space_update", id: space.id, space });
    if (Number.isFinite(since)) {
      const evs = ownerFeed(this.core, resync ? await this.core.store.latest(HISTORY_MAX_LIMIT) : await this.core.store.withCards(await this.core.store.since(since, HISTORY_MAX_LIMIT), since));
      for (const ev of evs) sendFrame(server, v1 ? { t: "ev", ev } : toMsgFrame(ev));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // RPC (cron 每 30 分钟): CF 额度检查与各服务端插件的定时任务合成一次 DO 请求
  // RPC (HxoaWatcher, #1080): 外包出去的 hxoa 提醒一轮里真有事 (要提醒, 断线状态变了) 才叫到这里
  async hxoaWatch(ops: WatchOp[]): Promise<void> {
    await capOf<{ applyWatch(ops: WatchOp[]): Promise<void> }>(this.core, CAP_WORKSPACE_LINK)?.applyWatch(ops);
  }

  async halfHourly(): Promise<string> {
    const r = await halfHourly(this.core, this.storage);
    return Object.keys(r).length ? JSON.stringify(r) : "";
  }

  private mayConnect(who: Principal, role: StreamRole, device: string): boolean {
    if (role === "client") return who.owner || !!who.member;
    if (role === "agent") return allowed(who, "agent");
    if (role === "chat") return mayListen(who);
    if (!allowed(who, "probe") || !device.startsWith(PROBE_DEVICE_PREFIX)) return false;
    return who.owner || !who.key.subject || device === `${PROBE_DEVICE_PREFIX}-${who.key.subject}`;
  }

  private async onMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (isCtxSocket(ws)) return void (typeof data === "string" && (await this.core.ctx.stream.relayIn(ws, data))); // 外接令牌的连接只认读副本的上行帧 (#1529), 其余不理
    if (typeof data !== "string") return void this.err(ws, CODE_BAD_REQUEST, ERR_BAD_FRAME);
    const att = attOf(ws);
    this.meter.as(...whoOfAttachment(att));
    try {
      if (att.proto === PROTO_V1) {
        let obj: unknown;
        try {
          obj = JSON.parse(data);
        } catch {
          return void this.err(ws, CODE_BAD_REQUEST, ERR_BAD_FRAME);
        }
        const f = typeof obj === "object" && obj !== null ? parseStreamFrame(obj as Record<string, unknown>) : null;
        if (typeof f === "string") return void this.err(ws, CODE_BAD_REQUEST, f, (obj as { aid?: string }).aid);
        if (f) return await this.handleStream(ws, att, f);
      }
      const frame = parseClientFrame(data);
      if (!frame) return void this.err(ws, CODE_BAD_REQUEST, ERR_BAD_FRAME);
      await this.handleLegacy(ws, att, frame);
    } catch (e) {
      const aid = aidOf(data);
      if (e instanceof ApiFail) this.err(ws, e.code, e.message, aid);
      else this.err(ws, "internal", String(e), aid);
    }
  }

  private async handleStream(ws: WebSocket, att: Attachment, f: StreamClientFrame): Promise<void> {
    const agents = this.core.agents;
    const isAgent = att.role === "agent";
    if (att.member) return this.err(ws, CODE_FORBIDDEN, ERR_FORBIDDEN);
    if ((f.t === "task" || f.t === "agent_hello" || f.t === "act_ack") !== isAgent) return this.err(ws, CODE_FORBIDDEN, ERR_FORBIDDEN);
    switch (f.t) {
      case "act": {
        const { t: _t, ...input } = f;
        const r = await agents.act(input, OWNER_ID);
        sendFrame(ws, { t: "act_ok", ...r });
        return;
      }
      case "overview": {
        const overview = buildOverview(ownerFeed(this.core, await this.core.store.latest(OVERVIEW_SCAN)), await agents.list(null, HISTORY_DEFAULT_LIMIT), Date.now());
        sendFrame(ws, { t: "overview", overview });
        return;
      }
      case "task": {
        const { t: _t, ...op } = f;
        const fallback = att.agents?.length === 1 ? att.agents[0] : undefined;
        const task = await agents.op(op, fallback ? { keyId: att.keyId ?? null, agent: fallback } : { keyId: att.keyId ?? null });
        sendFrame(ws, { t: "task", task });
        return;
      }
      case "agent_hello":
        agents.hello(ws, f.agent);
        return;
      case "act_ack":
        agents.ack(f.aid, { keyId: att.keyId ?? null });
        return;
    }
  }

  private async handleLegacy(ws: WebSocket, att: Attachment, frame: ClientFrame): Promise<void> {
    const metrics = this.core.metrics;
    if (frame.t.startsWith(TERM_FRAME_PREFIX) || frame.t.startsWith(FS_FRAME_PREFIX) || frame.t.startsWith(DK_FRAME_PREFIX)) return this.core.terms.route(ws, att, frame as TermFrame | FsFrame | DkFrame);
    if (att.member && frame.t !== "send" && frame.t !== "typing" && frame.t !== "quiet") return;
    if (att.role === "chat" && frame.t !== "typing") return;
    if (isAgFrame(frame)) return this.core.agentGui.handle(ws, att, frame);
    switch (frame.t) {
      case "watch":
        ws.serializeAttachment({ ...att, watch: frame.subjects } satisfies Attachment);
        metrics.primeWatcher(ws, frame.subjects.filter((s) => !(att.watch ?? []).includes(s)));
        if (frame.subjects.length && !(att.watch ?? []).length) sendFrame(ws, metrics.hostsFrame());
        metrics.rebalance();
        return;
      case "offer": case "metric": case "host": case "probe_update_status":
        return probeFrame(this.core, ws, att, frame);
      case "send":
        if (att.role !== "client") return;
        return chatSend(this.core, ws, att, frame, frame.file ? this.principalOf(att) : null);
      case "typing":
        return typingFrom(this.core, att, frame.channel);
      case "quiet":
        return this.core.sockets.setQuiet(ws, frame.on);
      case "ack":
        if (att.device.startsWith(ANDROID_DEVICE_PREFIX)) await this.core.pipeline.onAck(frame.seq);
        return;
      case "reg":
        if (att.role === "client") await this.storage.put(KEY_PUSH_TOKEN, frame.pushToken);
        return;
    }
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    await releaseWs(this.core, ws);
    // 1005 / 1006 是保留码, 不能用于主动关闭
    try {
      ws.close(code === ABNORMAL_CLOSE || code === NO_STATUS_CLOSE ? NORMAL_CLOSE : code, reason);
    } catch {
      // 已关闭
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await releaseWs(this.core, ws);
  }

  override async alarm(): Promise<void> {
    await this.timers.drain(Date.now(), async (name) => {
      this.meter.relabel(`alarm ${this.timers.labelOf(name)}`);
      await this.timers.run!(name);
    });
    await agentsAfter(this.core);
  }

  private err(ws: WebSocket, code: string, text: string, aid?: string): void {
    sendFrame(ws, aid ? { t: "err", code, text, aid } : { t: "err", code, text });
  }
}
