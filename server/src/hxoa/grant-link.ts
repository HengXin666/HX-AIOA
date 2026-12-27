import { AGENT_KIND_CAPS, MAPPING_TOKEN_EXPIRES, OTHER_PRODUCT, hxoaBindProfiles, hxoaLabelOf, type CtxGrant, type CtxWsItem, type Mapping, type PromptId, type WsBind } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { scopeText } from "../ctx/access";
import { ERR_BRIDGE_NO_WS } from "../ctx/constants";
import { kindPermsOk } from "../perm";
import { adapterFor, workspaceContext, workspacesText, type GrantAdvices, type WsContext } from "../ctx/grant-points";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { HxoaDown } from "./service";
import { agentBook, say } from "../prompts/book";
import { grantPlace, roomPlace, scopeMappings, withSnapshot } from "./mapping-api";
import type { LinkInput, LinkRow } from "./mapping";
import type { HxoaHub } from "./plugin";
import { Serial, timing } from "./session";


const ERR_KIND = "只有用户触发的云 Agent 经映射接入工作区; 本地 Agent 本来就在本机目录里";
const ERR_NO_MAPPING = "这里没有工作区映射, 先在项目, 域或群的设置里建一条";
const ERR_WS_SCOPE = "范围是整个工作区, 里面看得到的群都没有颁发人名下的工作区映射";
const ERR_NOT_OWNER = "这里的工作区映射不在调度令牌颁发人名下";
const UNPROCESSABLE = 422;
const NOT_FOUND = 404;
const HANDOVER = "handover";
const LOGIN_PROMPT: PromptId = "agent-setup-hxoa";
// 本地 Agent 本来就在本机目录里, 只拿外接令牌
const DISPATCH = "dispatch";
// Agent 名可带空格与中文 (Hark 2), hxoad 的身份名不收: 换成它认的写法, 一个字不剩用产品名, 都没有才叫 agent; 重名由 issueToken 加后缀
export const labelOf = (g: CtxGrant) => hxoaLabelOf(g.name, hxoaLabelOf(g.product === OTHER_PRODUCT ? "" : (g.product ?? "")));

/** 收回一条关联的连接令牌; 没收回成 (hxoad 离线, 管理令牌失效) 记进待删, 等群信息工作区段读到在线时补删 (P4 的机制)。 */
async function dropLinked(hub: HxoaHub, link: { conn: string; tok: string; owner: string }): Promise<boolean> {
  try {
    await hub.of(link.owner).deleteToken(link.conn, link.tok);
    return false;
  } catch (e) {
    if (e instanceof ApiFail && e.status === NOT_FOUND) return false;
    hub.mappings.markUnrevoked(link.conn, link.tok, link.owner);
    return true;
  }
}

/**
 * 这把外接令牌接入时开了工作区 (授权上的标记), 和关联还剩几把无关。
 * 标记之前颁发的: 有关联就算开了, 顺手补上标记, 之后关联删空也认得。
 */
export function wsGranted(core: Core, grant: CtxGrant, links: readonly LinkRow[]): boolean {
  if (grant.workspace) return true;
  if (!links.length) return false;
  const g = core.ctx.store.grant(grant.id);
  if (g && !g.workspace) core.ctx.store.update({ ...g, workspace: true });
  return true;
}

// 逐项结果里绑定的显示名: 备注, 名字, 工作区 id 依次取
const bindName = (b: WsBind): string => b.note || b.name || b.ws || b.conn;

/** 接入时签发失败的两种原因 (#23186): 连不上会在下次查清单时补签, 被拒的不再试。 */
export const ERR_ISSUE_DOWN = "暂时连不上 hxoad, 没建成连接令牌, 下次查清单 (hxaioa workspaces) 时自动补签";
export const ERR_ISSUE_REFUSED = "hxoad 拒绝建连接令牌";

/** 一把连接令牌都没建成, 且都是被明确拒绝 (#926 #23186): 授权留着只接消息, 去掉工作区标记, 之后不当作经映射接入。 */
function dropWsMark(core: Core, grant: CtxGrant): CtxGrant {
  const { workspace: _ws, ...rest } = grant;
  const g = core.ctx.store.grant(grant.id);
  if (g?.workspace) {
    const { workspace: _w, ...plain } = g;
    core.ctx.store.update(plain);
  }
  return rest;
}

// #700 前迁来的关联没记工作区 (ws 空), 算映射的第一个绑定
const linkFor = (links: LinkRow[], b: WsBind, first: WsBind) => links.find((l) => l.conn === b.conn && (l.ws || first.ws) === b.ws);

// 同一条授权的补发排队做, 同时到的转发不重复建令牌
export const topping = new Serial();

/**
 * 授权颁发后映射才加的绑定, 给这个已接入的 Agent 补一把连接令牌 (幂等: 有关联的不再建; 哪把建失败就跳过, 下次再补)。
 * 有外接令牌明文 (网页指引) 时照颁发一样封好, 之后网页指引里也有; 没有 (派活初始化提示) 时不封, 明文只在这次给出。返回新令牌 绑定键 → 密钥。
 */
async function topUp(core: Core, hub: HxoaHub, m: Mapping, grant: CtxGrant, token?: string): Promise<Map<string, string>> {
  // #1660 续: 同一把令牌已有人在签发 (另一次 topUp 或查清单) 时最多等 queueMs, 不再无限排队把清单堵过 CLI 的 120 秒;
  // 等不到就这次不补, 那边签发成了会落下关联, 下次 (清单或转发) 直接用
  const got = await topping.within(grant.id, timing.queueMs, async () => {
    const out = new Map<string, string>();
    const links = hub.mappings.linksByGrant(grant.id);
    if (!wsGranted(core, grant, links)) return out;
    const svc = hub.of(m.owner);
    // 只补颁发人本人直授的 (#1327 #1383): 映射解析来的与记在别人名下的不给登录, 补了也给不出去
    const todo = m.binds.filter((b) => !linkFor(links, b, m.binds[0]!) && m.owner === grant.uid && hub.grantWs.has(grant.id, grant.uid, b));
    // 各绑定并行签发, 每次按 issueMs (#1660 续): 以前逐个串着各等默认 20 秒, 两个绑定都挂住就是 40 秒起
    // 签成的几把收齐一次记 (#2217): link_all 与 conn_tok 只写一遍
    const rows: LinkInput[] = [];
    await Promise.all(
      todo.map(async (b) => {
        const t = await svc.issueToken(b.conn, b.ws, labelOf(grant), timing.issueMs).catch((e: unknown) => {
          console.warn(`hxoa: 授权 ${grant.id} 补签 ${b.conn}/${b.ws} 失败: ${e instanceof Error ? e.message : String(e)}`);
          return null;
        });
        if (!t) return;
        rows.push({ grant: grant.id, conn: b.conn, tok: t.id, ws: b.ws, base: t.base, sealed: token ? await seal(token, t.secret) : "" });
        out.set(bindKey(b), t.secret);
      }),
    );
    hub.mappings.linkMany(rows, m.owner);
    if (out.size) hub.status.drop(m);
    return out;
  });
  if (!got) console.warn(`hxoa: 授权 ${grant.id} 补签时前面的签发 ${timing.queueMs / 1000} 秒没做完, 这次不补`);
  return got?.ok ?? new Map<string, string>();
}
const bindKey = (b: Pick<WsBind, "conn" | "ws">) => `${b.conn}\n${b.ws}`;

/** 干活的接入 (#20336): 有派活权限, 或主人手动派活的会话 (适配器 manualSession)。 */
export const worksIn = async (core: Core, g: CtxGrant): Promise<boolean> => g.perms.includes(DISPATCH) || (await adapterFor(core, g.product)).manualSession(g.target);

/** 接入时建成连接令牌的那几项记成颁发人本人的直授 (#20336), 已有的直授保留, 同键或同接入同工作区不重复 (新加的之间也比, 同仓库两台机器共用一个逻辑键, #1486)。 */
export function directAtIssue(hub: HxoaHub, grant: CtxGrant, binds: readonly WsBind[]): void {
  const keep = hub.grantWs.rows(grant.id).map(({ key, conn, ws, name, host, path }) => ({ key, conn, ws, name, host, path }));
  const all = [...keep];
  for (const b of binds) {
    const key = b.key || `${b.conn}/${b.ws}`;
    if (!all.some((r) => r.key === key || (r.conn === b.conn && r.ws === b.ws))) all.push({ key, conn: b.conn, ws: b.ws, name: bindName(b), host: b.host ?? "", path: b.path ?? "" });
  }
  if (all.length > keep.length) hub.grantWs.set(grant.id, grant.uid, all);
}

/**
 * 带工作区的调度接入 (#1484): 新接, 复用, 待报到的令牌都就地补开, 不收回重颁 (复用的令牌可能在进行中的议题里)。
 * 调度令牌自己有 dispatch 才补开 (权限不超过接入人): 补 dispatch, 补工作区标记, 范围映射的绑定记颁发人本人的直授 (旧直授保留);
 * 不调 hxoad, 缺的连接令牌由 topUp 在它下一次读清单时补建。
 */
function bridgeWorks(core: Core, hub: HxoaHub, by: CtxGrant, id: string): CtxGrant | null {
  const g = core.ctx.store.grant(id);
  const place = !!g && AGENT_KIND_CAPS[g.kind].workspace ? grantPlace(core, g.scope) : null;
  const m = place ? hub.mappings.resolve(place)?.mapping : undefined;
  if (!g || !m || m.owner !== g.uid || !by.perms.includes(DISPATCH)) return null;
  const more = !g.perms.includes(DISPATCH) && kindPermsOk(core, g.uid, g.kind, [...g.perms, DISPATCH]);
  const next: CtxGrant = { ...g, perms: more ? [...g.perms, DISPATCH] : g.perms, workspace: true };
  if (more || !g.workspace) core.ctx.store.update(next);
  directAtIssue(hub, next, m.binds);
  return next;
}

/** 同一主人的几条映射并成一条签发 (#1774 w: 范围): 绑定按顺序去重 (同接入同工作区算一个); 没有回 undefined。 */
export function mergeMappings(ms: readonly Mapping[]): Mapping | undefined {
  const [first] = ms;
  if (!first) return undefined;
  const binds: WsBind[] = [];
  for (const b of ms.flatMap((y) => y.binds)) if (!binds.some((x) => x.conn === b.conn && x.ws === b.ws)) binds.push(b);
  return { ...first, binds };
}

/** 一条授权 = 外接令牌 + 映射每个绑定一把 hxoa 连接令牌 (#612 P7, #700): 颁发时一起建, 吊销时一起收, 网页指引里一起给。 */
export const GRANT_ASPECTS: GrantAdvices<HxoaHub> = {
  // 只认要了 workspace 的请求, 其余原样交给下一层 (#926): 接不上工作区不整单失败, 授权照发只接消息, 逐项回结果
  "agent.grant.issue": async (hub, jp, next, ctx) => {
    const x = jp.input;
    if (!x.workspace) return next();
    if (!AGENT_KIND_CAPS[x.req.kind].workspace) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_KIND);
    const core = ctx.core();
    // #1774 w: 范围自己不挂映射: 按它看得到各群的映射接, 只接颁发人名下的 (不替它接别人的机器); 群, 域, 项目照旧一条
    const whole = !grantPlace(core, x.req.scope);
    const ms = scopeMappings(core, hub, { uid: x.uid, scope: x.req.scope }).filter((y) => !whole || y.owner === x.uid);
    const m = mergeMappings(ms);
    if (!m) {
      const out = await next({ ...x, workspace: false });
      return { ...out, workspaceReport: [{ name: scopeText(core, x.req.scope), state: "skipped", reason: whole ? ERR_WS_SCOPE : ERR_NO_MAPPING }] };
    }
    const out = await next({ ...x, req: { ...x.req, workspace: true, ttlMs: MAPPING_TOKEN_EXPIRES - x.now } });
    const svc = hub.of(m.owner);
    // 绑定逐个建连接令牌: 建不成的那项跳过并记原因, 已建的与外接令牌都不收回
    const issued: { b: WsBind; id: string; base: string; secret: string }[] = [];
    const report: CtxWsItem[] = [];
    // #23186 连不上 (HxoaDown: 超时, 网络, 隧道 5xx) 的绑定不算放弃: 留着工作区标记与直授, 下次查清单时 loginAt 补签; 只有 hxoad 明确拒绝的才算没接上
    const later: WsBind[] = [];
    // 各绑定并行签发, 每次按 issueMs (#1660 续): 以前逐个串着各等默认 20 秒, 两台挂住接入就要 40 秒起; 结果按绑定原顺序记
    const tries = await Promise.all(m.binds.map((b) => svc.issueToken(b.conn, b.ws, labelOf(out.grant), timing.issueMs).then((t) => ({ b, t }), (e: unknown) => ({ b, e }))));
    for (const r of tries) {
      if ("t" in r) {
        issued.push({ b: r.b, ...r.t });
        report.push({ name: bindName(r.b), state: "linked" });
        continue;
      }
      const text = r.e instanceof Error ? r.e.message : String(r.e);
      if (r.e instanceof HxoaDown) later.push(r.b);
      report.push({ name: bindName(r.b), state: "skipped", reason: r.e instanceof HxoaDown ? `${ERR_ISSUE_DOWN}: ${text}` : `${ERR_ISSUE_REFUSED}: ${text}` });
    }
    // 各绑定的令牌收齐一次记 (#2217): 以前每把各重写一遍 link_all 与 conn_tok
    hub.mappings.linkMany(await Promise.all(issued.map(async (t) => ({ grant: out.grant.id, conn: t.b.conn, tok: t.id, ws: t.b.ws, base: t.base, sealed: await seal(out.token, t.secret) }))), m.owner);
    if (!issued.length && !later.length) return { ...out, grant: dropWsMark(core, out.grant), workspaceReport: report };
    // #20336 颁发人是机器主人, 接入时选了同时接入工作区, 且是干活的接入: 当场记成直授, 新接进来的不用再等人手动勾。
    // 干活 = 给了派活权限, 或主人自己手动派活的会话 (Hark 这类: 适配器把权限收窄到 read,send, 活在主人对话里派);
    // 其余只读只发的接入 (桥接只读, 没派活的) 仍按 #1316 #1327 只列不给登录
    // 连不上的那几项一并记直授 (#23186), 否则补签时会被当成没直授
    if (m.owner === out.grant.uid && (await worksIn(core, out.grant))) directAtIssue(hub, out.grant, [...issued.map((t) => t.b), ...later]);
    for (const y of ms) hub.status.drop(y);
    return { ...out, ...(issued.length ? { workspace: { tok: issued[0]!.id } } : {}), workspaceReport: report };
  },
  // #1636 接人前先核: 这里有工作区映射且在颁发人名下才接, 否则不移组不改名不发令牌, 当场说清
  "ctx.dispatch.bridge": async (hub, jp, next, ctx) => {
    const { req, grant: by } = jp.input;
    if (!req.workspace) return next();
    const core = ctx.core();
    // #2209: 取消重开按原范围 (项目 / 域 / 工作区) 重颁的不预检, 工作区由 agent.grant.issue 按范围签, 签不上照发并回逐项原因
    const place = req.scope ? undefined : grantPlace(core, { kind: "room", channel: req.room, ...(req.topic ? { topic: req.topic } : {}) });
    const m = place ? hub.mappings.resolve(place)?.mapping : undefined;
    if (!req.scope && (!m || m.owner !== by.uid)) throw new ApiFail(UNPROCESSABLE, CODE_BAD_REQUEST, `${ERR_BRIDGE_NO_WS}: ${m ? ERR_NOT_OWNER : ERR_NO_MAPPING}; 只想让它只读看看就加 --readonly`);
    const out = await next();
    const grant = bridgeWorks(core, hub, by, out.grant.id);
    return grant ? { ...out, grant } : out;
  },
  "agent.grant.revoke": async (hub, jp, next) => {
    const out = await next();
    // 换令牌 (#1899) 时直授行留给 agent.grant.handover 搬到新令牌, 连接令牌照收
    if (jp.input.cause !== HANDOVER) hub.grantWs.drop(jp.input.grant.id);
    const links = hub.mappings.linksByGrant(jp.input.grant.id);
    if (!links.length) return out;
    let pending = false;
    for (const l of links) pending = (await dropLinked(hub, l)) || pending;
    hub.mappings.unlink(jp.input.grant.id);
    hub.mappings.endSession(jp.input.grant.id, Date.now());
    return pending ? { ...out, pending } : out;
  },
  // 换令牌 (#1899): 同一颁发人时旧令牌的直授并给新令牌并开工作区标记, 新令牌下次查清单按直授当场签发自己的连接令牌; 没有新令牌或颁发人不同只清旧行
  "agent.grant.handover": async (hub, jp, next, ctx) => {
    const out = await next();
    const { from, to } = jp.input;
    if (!to || to.uid !== from.uid || to.id === from.id) return (hub.grantWs.drop(from.id), out);
    const carried = hub.grantWs.carry(from.id, to.id);
    const core = ctx.core();
    const g = carried.length ? core.ctx.store.grant(to.id) : null;
    if (g && !g.workspace) core.ctx.store.update({ ...g, workspace: true });
    return { carried: [...out.carried, ...carried] };
  },
  // 全部工作区一段 (各自的登录), 密钥用外接令牌明文解; 一把都解不开 (令牌对不上) 就不给这一段
  "agent.grant.login": async (hub, jp, next, ctx) => {
    const out = await next();
    const core = ctx.core();
    const list = (await workspaceContext(core, { grant: jp.input.grant, token: jp.input.token, mint: true })).list;
    // 没直授的项也列名称 (#1327): 工作区一段照给, 只是不带登录, 别的说明 (归档, 派 issue) 不跟着丢
    if (!list.length || !wsGranted(core, jp.input.grant, hub.mappings.linksByGrant(jp.input.grant.id))) return out;
    const first = list.find((w) => w.token);
    const book = agentBook(core.prompts, jp.input.grant); // 按厂商取 (#2049)
    const workspaces = workspacesText(book, list);
    const vars = { workspaces, hxoaBase: first?.base ?? "", hxoaToken: first?.token ?? "" };
    return { logins: [...out.logins, say(book, LOGIN_PROMPT, { name: jp.input.grant.name, ...vars })], vars: { ...out.vars, ...vars } };
  },
  // 群 (或授权范围) 映射的全部绑定, 不替 Agent 选; 看的是经映射接入的 Agent 时带它那把的地址, 有外接令牌明文时解出连接令牌
  "workspace.context": async (hub, jp, next, ctx) => {
    const out = await next();
    const x = jp.input;
    const core = ctx.core();
    // #1774 w: 范围的令牌没给群时按它看得到各群的映射列 (和接入时签发同一来源), 不再一项都不列
    const hits = x.channel ? [hub.mappings.resolve(roomPlace(core, x.channel))?.mapping].filter((y): y is Mapping => !!y) : x.grant ? scopeMappings(core, hub, x.grant) : [];
    const lists = await Promise.all(hits.map((hit) => contextOf(core, hub, hit, x)));
    return { list: [...out.list, ...lists.flat()] };
  },
};

/** 一条映射的工作区段: 只补它授权范围解析到的映射 (群覆盖了别的工作区时不替它扩权); 只有颁发人本人直授的绑定带登录。 */
async function contextOf(core: Core, hub: HxoaHub, hit: Mapping, x: { grant?: CtxGrant; token?: string; mint?: boolean }): Promise<WsContext[]> {
  const m = await withSnapshot(hub, hit);
  const own = x.mint && x.grant ? scopeMappings(core, hub, x.grant).some((y) => y.id === m.id) : false;
  const fresh = own && x.grant ? await topUp(core, hub, m, x.grant, x.token) : new Map<string, string>();
  const links = x.grant ? hub.mappings.linksByGrant(x.grant.id) : [];
  const profiles = hxoaBindProfiles(m.binds);
  const list = await Promise.all(
    m.binds.map(async (b, i): Promise<WsContext> => {
      const l = linkFor(links, b, m.binds[0]!);
      // 网页指引, 接入说明与派活初始化都经这里, 和清单同一条规则 (#1327 #1383): 只有颁发人本人直授的绑定带登录
      const direct = !!x.grant && m.owner === x.grant.uid && hub.grantWs.has(x.grant.id, x.grant.uid, b);
      const token = !direct ? null : (fresh.get(bindKey(b)) ?? (x.token && l?.sealed ? await unseal(x.token, l.sealed).catch(() => null) : null));
      const p = profiles[i]!;
      return { name: b.name ?? b.ws, ...(b.host ? { host: b.host } : {}), ...(b.path ? { path: b.path } : {}), ...(b.note ? { note: b.note } : {}), ...(l?.base ? { base: l.base } : {}), profile: p, ...(token ? { token } : {}) };
    }),
  );
  return list;
}
