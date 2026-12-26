import { hxoaBindProfiles, hxoaPick, hxoaPrimaryRemote, hxoaWsKey, withBinds, type AgentWsItem, type AgentWsList, type CtxGrant, type HxoaGrantWs, type HxoaState, type HxoaToken, type Mapping, type WsCandidate, type WsBind } from "@hx-aioa/protocol";
import { gwDefer, gwDeferring, type GwDone, type GwFetch } from "../cloud-agent/gw-prefetch";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { say, sayPart } from "../prompts/book";
import { grantPlace, scopeMappings, withSnapshot } from "./mapping-api";
import type { LinkRow } from "./mapping";
import type { HxoaHub } from "./plugin";
import { HxoaDown } from "./service";
import { directAtIssue, labelOf, topping, worksIn, wsGranted } from "./grant-link";

import { timing } from "./session";
export { timing };
const NOT_FOUND = 404;
const NOTES = "agent-workspace-notes";

/** state: 这次读到的状态; beat: 状态没读到但推送心跳新鲜时它报的工作区 id; why: 没读到状态的原因。 */
export type Machine = { id: string; name: string; state: HxoaState | null; beat?: string[]; why?: string };

type Read<T> = { ok: T } | { why: string };

async function within<T>(p: Promise<T>, ms: number): Promise<Read<T>> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<Read<T>>((ok) => (timer = setTimeout(() => ok({ why: `读状态超过 ${ms / 1000} 秒没回` }), ms)));
  const got = p.then(
    (v): Read<T> => ({ ok: v }),
    (e: unknown): Read<T> => ({ why: e instanceof Error ? e.message : String(e) }),
  );
  return Promise.race([got, late]).finally(() => clearTimeout(timer));
}

/** 账号全部接入按全局机器顺序, 各读一次状态 (并行)。 */
/** waitConn: 只有这一台等 timing.provisionMs (开通的目标机), 其余照 timing.stateMs; 不然一台离线的就让开通白等 45 秒 (#1212 线上 new 超过 120 秒)。 */
async function machinesOf(hub: HxoaHub, uid: string, waitConn?: string): Promise<Machine[]> {
  const svc = hub.of(uid);
  return Promise.all(
    hub.order.rank(uid).map(async (m): Promise<Machine> => {
      const ms = m.id === waitConn ? timing.provisionMs : timing.stateMs;
      const r = await within(svc.state(m.id, ms), ms);
      if ("ok" in r) return (hub.taken.seed(m.id, r.ok), { ...m, state: r.ok });
      const beat = hub.live.beatWs(m.id, Date.now());
      return { ...m, state: null, why: r.why, ...(beat ? { beat } : {}) };
    }),
  );
}

/** 没读到状态的机器各一句原因, 给离线提示用; 心跳还在的注明。 */
export function machineWhy(machines: readonly Machine[], conns: ReadonlySet<string>): string {
  return machines
    .filter((m) => !m.state && m.why && conns.has(m.id))
    .map((m) => `${m.name}: ${m.why}${m.beat ? " (推送心跳在, 按在线算)" : ""}`)
    .join("; ");
}

/** 全部在线机器的工作区按逻辑键分组 (在线的才进候选)。 */
function groups(machines: Machine[]): { byKey: Map<string, WsCandidate[]>; remote: Map<string, string> } {
  const byKey = new Map<string, WsCandidate[]>();
  const remote = new Map<string, string>();
  for (const m of machines) {
    for (const w of m.state?.workspaces ?? []) {
      const key = hxoaWsKey(m.id, w);
      const r = hxoaPrimaryRemote(w.remotes ?? []);
      if (r && !remote.has(key)) remote.set(key, r.url);
      byKey.set(key, [...(byKey.get(key) ?? []), { conn: m.id, host: m.name, ws: w.id, name: w.name || w.path, path: w.path, online: true }]);
    }
  }
  return { byKey, remote };
}

/** 绑定的逻辑键记在映射里 (WsBind.key): 这次读到那台就按它现在的远端更新; 读的这几秒里映射被换掉了就不写。DO 回收后那台离线也认得出。 */
function learnKeys(hub: HxoaHub, m: Mapping, machines: Machine[]): Mapping {
  const keyOf = (b: WsBind) => {
    const w = machines.find((x) => x.id === b.conn)?.state?.workspaces.find((x) => x.id === b.ws);
    return w ? hxoaWsKey(b.conn, w) : b.key;
  };
  if (m.binds.every((b) => keyOf(b) === b.key)) return m;
  const cur = hub.mappings.get(m.scope);
  if (!cur || cur.id !== m.id) return m;
  const out = withBinds(cur, cur.binds.map((b) => ({ ...b, ...(keyOf(b) ? { key: keyOf(b) } : {}) })));
  hub.mappings.put(out);
  return out;
}

type Allowed = { key: string; bind: WsBind; cands: WsCandidate[] };

/** 绑定没记远端键 (#749 之前建的映射) 且那台这次没读到: 自成一组, 不按名字猜 (猜错会给没授权过的仓库建可写登录)。 */
function keyOf(b: WsBind): string {
  return b.key ?? hxoaWsKey(b.conn, { id: b.ws });
}

/** 可用集合 = 授权范围解析到的映射绑定加上直授的, 换成逻辑键 (同仓去重); 绑定所在机器离线时按快照补一个离线候选。 */
function allowed(binds: readonly WsBind[], machines: Machine[], byKey: Map<string, WsCandidate[]>): Allowed[] {
  const out: Allowed[] = [];
  for (const b of binds) {
    const key = keyOf(b);
    const cands = byKey.get(key) ?? [];
    const host = machines.find((x) => x.id === b.conn)?.name ?? b.host ?? b.conn;
    // 状态没读到但心跳新鲜且报了这个工作区: 按快照补的候选算在线 (#1260)
    const alive = !!machines.find((x) => x.id === b.conn)?.beat?.includes(b.ws);
    const own = cands.some((c) => c.conn === b.conn && c.ws === b.ws) ? [] : [{ conn: b.conn, host, ws: b.ws, name: b.name ?? b.ws, path: b.path ?? "", online: alive }];
    const hit = out.find((a) => a.key === key);
    if (hit) hit.cands.push(...own.filter((c) => !hit.cands.some((x) => x.conn === c.conn && x.ws === c.ws)));
    else out.push({ key, bind: b, cands: [...cands, ...own] });
  }
  return out;
}

/**
 * 一组机器主人的绑定: 映射 (它的主人) 与直授 (外接令牌的颁发人, #749 切片 2) 是同一人时并成一组, 映射在前 (接入说明的 HXOA_PROFILE 不变), 同键的直授不重复。
 * binds 为空的一组只为收回: 这个人名下还有关联的连接令牌, 但已经没有可用的绑定。
 */
type Source = { owner: string; binds: WsBind[]; direct: WsBind[]; mapping?: Mapping; machines: Machine[] };

// 一把外接令牌牵涉的机器主人: 范围解析到的映射主人, 直授人, 还挂着连接令牌的人
function ownersOf(core: Core, hub: HxoaHub, grant: CtxGrant) {
  const place = grantPlace(core, grant.scope);
  const hit = place ? hub.mappings.resolve(place)?.mapping : undefined;
  const direct = hub.grantWs.binds(grant.id);
  const owners = [...new Set([...(hit ? [hit.owner] : []), ...direct.map((d) => d.owner), ...hub.mappings.linksByGrant(grant.id).map((l) => l.owner)])];
  return { hit, direct, owners };
}

/** 列工作区要读的各台 /state (#1590): 和 machinesOf 同一批机器, 同一个超时; 读不出接入行的 (旧版令牌) 不列, Hub 自己当场报错。 */
export async function statePlan(core: Core, hub: HxoaHub, grant: CtxGrant): Promise<GwFetch[]> {
  const out: GwFetch[] = [];
  for (const owner of ownersOf(core, hub, grant).owners) {
    for (const m of hub.order.rank(owner)) {
      const f = await hub.of(owner).adminFetch(m.id).catch(() => null);
      if (f) out.push({ ...f, ms: timing.stateMs });
    }
  }
  return out;
}

async function sourcesOf(core: Core, hub: HxoaHub, grant: CtxGrant, waitConn?: string): Promise<Source[]> {
  const { hit, direct, owners } = ownersOf(core, hub, grant);
  return Promise.all(
    owners.map(async (owner): Promise<Source> => {
      const machines = await machinesOf(hub, owner, waitConn);
      const m = hit && hit.owner === owner ? learnKeys(hub, await withSnapshot(hub, hit), machines) : undefined;
      const binds = [...(m?.binds ?? [])];
      // 同键或同一工作区 (同接入同 id) 的直授不重复: 不然一个目录在清单里两条 (#1212 线上: 映射里键还是旧的, 直授是新键)
      for (const d of direct) if (d.owner === owner && !binds.some((b) => keyOf(b) === d.bind.key || (b.conn === d.bind.conn && b.ws === d.bind.ws))) binds.push(d.bind);
      return { owner, binds, direct: direct.filter((d) => d.owner === owner).map((d) => d.bind), machines, ...(m ? { mapping: m } : {}) };
    }),
  );
}

// #700 前迁来的关联没记工作区 (ws 空), 算映射的第一个绑定
const linkAt = (links: LinkRow[], c: Pick<WsCandidate, "conn" | "ws">, first: WsBind | undefined) => links.find((l) => l.conn === c.conn && (l.ws || first?.ws) === c.ws);

// 代做 (#1673): Worker 交回的 fill 里, 收回与补标不在 DO 里等 hxoad, 记成清单由 Worker 后台做, 结果按 tag 回来由 settleDone 记账
type SideTag = { k: "del" | "temp"; owner: string; conn: string; tok: string };
const tokPath = (tok: string) => `/tokens/${tok}`;

async function deferSide(hub: HxoaHub, t: SideTag, method: string, body?: unknown): Promise<boolean> {
  if (!gwDeferring()) return false;
  const f = await hub.of(t.owner).adminFetch(t.conn, tokPath(t.tok)).catch(() => null);
  return !!f && gwDefer({ ...f, method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), ms: timing.sideMs, tag: JSON.stringify(t) });
}

/** Worker 代做完的结果: 收回没成 (不是 404) 记待删由补删接着做; 补标成了或令牌已不在记标记, 没成下次再标。和在 DO 里自己做的记账一样。 */
export function settleDone(hub: HxoaHub, done: readonly GwDone[]): void {
  for (const d of done) {
    let t: SideTag;
    try {
      t = JSON.parse(d.tag) as SideTag;
    } catch {
      continue;
    }
    const gone = d.status === NOT_FOUND;
    if (t.k === "del" && !d.ok && !gone) hub.mappings.markUnrevoked(t.conn, t.tok, t.owner);
    if (t.k === "temp" && (d.ok || gone)) hub.mappings.flag(tempFlag(t.conn, t.tok));
  }
}

async function revokeLink(hub: HxoaHub, l: Pick<LinkRow, "grant" | "conn" | "tok" | "owner">): Promise<void> {
  if (!(await deferSide(hub, { k: "del", owner: l.owner, conn: l.conn, tok: l.tok }, "DELETE")))
    await hub
      .of(l.owner)
      .deleteToken(l.conn, l.tok, timing.sideMs)
      .catch((e: unknown) => (e instanceof ApiFail && e.status === NOT_FOUND ? undefined : hub.mappings.markUnrevoked(l.conn, l.tok, l.owner)));
  hub.mappings.dropLink(l.grant, l.conn, l.tok);
}

/**
 * 撤掉的才收回: 这次读到了那台的状态, 关联的 (接入, 工作区) 既不是现有绑定, 也不在可用集合的任何候选里; 读不到状态 (离线, 超时, 报错) 的那台一律保留。
 * keepLast: 这次一把登录都没给出 (新机器离线, 建令牌失败) 时不把关联删空, 留最后一把, 等给出新登录的那次再收; 主人取消勾选时不留。
 */
async function prune(hub: HxoaHub, s: Source, keep: Allowed[], keepLast: boolean, grant: string): Promise<void> {
  const links = hub.mappings.linksByGrant(grant).filter((l) => l.owner === s.owner);
  const read = new Set(s.machines.filter((c) => c.state).map((c) => c.id));
  const used = (l: LinkRow) => s.binds.some((b) => b.conn === l.conn && b.ws === (l.ws || s.binds[0]!.ws)) || keep.some((a) => a.cands.some((c) => c.conn === l.conn && c.ws === l.ws));
  const gone = links.filter((l) => read.has(l.conn) && !used(l));
  // 各收各的, 并行 (#1660): 串着收时每把连不上都等满一次超时
  await Promise.all((keepLast && gone.length === links.length ? gone.slice(0, -1) : gone).map((l) => revokeLink(hub, l)));
}

/** 这把连接令牌 hxoad 现在看它在线 (Agent 正连着)。 */
const inUse = (machines: Machine[], l: Pick<LinkRow, "conn" | "tok">) => machines.some((c) => c.id === l.conn && c.state?.workspaces.some((w) => w.tokens.some((t) => t.id === l.tok && t.online)));

type Login = { base: string; secret: string; tok: string };

/**
 * 挑中的机器上没有它的连接令牌就建一把 (只在线时), 用外接令牌明文封好记进关联; 封存的解不开时不换新的, 返回 "unsealed" 让调用方说明。
 * 没封存的旧令牌 (派活初始化时补发, #854 前也有转发补的) 正连着时也不换: 换了它正在跑的会话当场断, 新令牌的身份名与工作树分支 (hxoad 按 标签-令牌 id 起) 也会变; 返回 "inuse", 等它下线再换。
 */
/** 关联的连接令牌在那台上的样子: 读到状态且找到是它, 读到状态却没有是 null (被 hxoad 回收或主人删了), 读不到状态是 undefined。 */
function tokOn(machines: Machine[], l: Pick<LinkRow, "conn" | "tok">): HxoaToken | null | undefined {
  const m = machines.find((c) => c.id === l.conn);
  if (!m?.state) return undefined;
  for (const w of m.state.workspaces) {
    const t = w.tokens.find((x) => x.id === l.tok);
    if (t) return t;
  }
  return null;
}

/**
 * 回收 (hxoa#87, #1063): 映射颁发的是临时连接, 闲置过交接期 hxoad 会收掉。读到那台状态而令牌已不在, 关联作废, 这次重新颁发;
 * 还在但是 hxoa#87 之前建的没标临时, 顺手补标, 好让它也能折叠和回收 (老 hxoad 不认, 不碍事)。
 */
async function settleLink(hub: HxoaHub, s: Source, l: LinkRow | undefined): Promise<LinkRow | undefined> {
  if (!l) return l;
  const t = tokOn(s.machines, l);
  if (t === null) {
    hub.mappings.dropLink(l.grant, l.conn, l.tok);
    return undefined;
  }
  // 状态读不到 (大仓 worker 多时 hxoad 的 state 会超过 6 秒) 也补标, 每把只成功标一次; 但那台连推送心跳都没有就是离线,
  // 补标必然连不上, 在 DO 里白等到超时 (#1653): 不发, 等它回来读到状态再判, 期间唤醒补标照旧兜底
  const m = s.machines.find((c) => c.id === l.conn);
  if (!t?.temp && (t || m?.beat)) await markTempOnce(hub, s.owner, l.conn, l.tok);
  return l;
}

const tempFlag = (conn: string, tok: string) => `temp:${conn}:${tok}`;
const TEMP_DONE = "temp:backfilled";
// 没标完 (有接入连不上) 时一天只试一次 (#1043): 不然每次唤醒都读全部连接令牌, 每把再查一次标记
const TEMP_TRY = "temp:try:";
// 每次唤醒最多补标这么多把 (免费套餐一次调用的子请求有上限)
const TEMP_BATCH = 20;

/** 让 hxoad 把这把连接令牌标成临时 (hxoa#87), 标成或令牌已不在 (404) 都记下, 之后不再发; hxoad 连不上下次再试。 */
async function markTempOnce(hub: HxoaHub, owner: string, conn: string, tok: string): Promise<void> {
  const k = tempFlag(conn, tok);
  if (hub.mappings.flagged(k)) return;
  if (await deferSide(hub, { k: "temp", owner, conn, tok }, "PATCH", { temp: true })) return;
  await hub
    .of(owner)
    .markTemp(conn, tok, timing.sideMs)
    .then(
      () => hub.mappings.flag(k),
      (e: unknown) => (e instanceof ApiFail && e.status === NOT_FOUND ? hub.mappings.flag(k) : undefined),
    );
}

/** 唤醒时补标 hxoa#87 之前颁发的连接令牌 (#1063): 没人再列工作区的老 Agent 也能被 hxoad 识别为临时并回收; 全部标完记一个总标记, 之后唤醒只读一行。 */
export async function backfillTemp(hub: HxoaHub, now = Date.now()): Promise<void> {
  if (hub.mappings.flagged(TEMP_DONE)) return;
  const day = TEMP_TRY + new Date(now).toISOString().slice(0, 10);
  if (hub.mappings.flagged(day)) return;
  hub.mappings.unflag(TEMP_TRY, day);
  hub.mappings.flag(day);
  const todo = hub.mappings.allLinks().filter((l) => !hub.mappings.flagged(tempFlag(l.conn, l.tok)));
  if (!todo.length) {
    hub.mappings.unflag(TEMP_TRY, "");
    return hub.mappings.flag(TEMP_DONE);
  }
  for (const l of todo.slice(0, TEMP_BATCH)) await markTempOnce(hub, l.u, l.conn, l.tok);
}

/** 签发登录失败 (#23186): issuedown 连不上 hxoad, 下次再查会再试; issuefail hxoad 回了错误。detail 是原话。 */
type IssueMiss = { why: "issuedown" | "issuefail" | "issuebusy"; detail: string };
const isMiss = (g: unknown): g is IssueMiss => !!g && typeof g === "object" && "why" in g;

/** mint: 这次拿到了签发队 (topping), 可以签发与收旧; 没拿到 (#1660 续) 只给已封存的, 缺的明说正在签发, 不碰 hxoad 写接口。 */
async function loginAt(core: Core, hub: HxoaHub, s: Source, x: { grant: CtxGrant; token: string }, links: LinkRow[], pick: WsCandidate, mint: Mint): Promise<Login | "unsealed" | "inuse" | IssueMiss | null> {
  const l = await settleLink(hub, s, linkAt(links, pick, s.binds[0]));
  if (l?.sealed) {
    const secret = await unseal(x.token, l.sealed).catch(() => null);
    if (secret) return { base: l.base, secret, tok: l.tok };
    console.warn(`hxoa: 授权 ${x.grant.id} 在接入 ${l.conn} 上封存的连接令牌解不开, 不换新的`);
    return "unsealed";
  }
  if (l && inUse(s.machines, l)) return "inuse";
  if (!pick.online) return null;
  if (mint !== true) return { why: "issuebusy", detail: mint.busy };
  let t;
  try {
    t = await hub.of(s.owner).issueToken(pick.conn, pick.ws, labelOf(x.grant), timing.issueMs);
  } catch (e) {
    return { why: e instanceof HxoaDown ? "issuedown" : "issuefail", detail: e instanceof Error ? e.message : String(e) };
  }
  const row = { grant: x.grant.id, conn: pick.conn, tok: t.id, ws: pick.ws, owner: s.owner };
  hub.mappings.link({ ...row, base: t.base, sealed: await seal(x.token, t.secret) }, s.owner);
  // 建令牌那几秒里外接令牌被吊销了: 吊销读关联时还没有这一行, 这里收回
  if (!core.ctx.store.grant(x.grant.id)) {
    await revokeLink(hub, row);
    return null;
  }
  // 转发与派活补发的那把没封存 (明文只给了那一次): 新的落下后再收回旧的
  if (l) await revokeLink(hub, l);
  return { base: t.base, secret: t.secret, tok: t.id };
}

/** 一组的可用集合与选机 (只读, 不建令牌)。 */
function picksOf(s: Source) {
  const { byKey, remote } = groups(s.machines);
  const list = allowed(s.binds, s.machines, byKey);
  const rank = s.machines.map((c) => c.id);
  const bound = (c: WsCandidate) => s.binds.some((b) => b.conn === c.conn && b.ws === c.ws);
  const picks = list.flatMap((a) => {
    const p = hxoaPick(a.cands, rank, bound);
    return p ? [{ a, ...p }] : [];
  });
  return { list, picks, remote };
}

/** 转授用 (#1767): 这把外接令牌清单里每一项的来源 (机器主人), profile 与选中的那台, 和 listFor 同一套分组选机; 只读, 不签发不收回, 不另读机器。 */
export async function grantPicks(core: Core, hub: HxoaHub, grant: CtxGrant): Promise<{ owner: string; profile: string; snap: HxoaGrantWs }[]> {
  const sources = await sourcesOf(core, hub, grant);
  return sources.flatMap((s) => {
    const profiles = hxoaBindProfiles(s.binds);
    return picksOf(s).picks.map(({ a, pick }) => ({ owner: s.owner, profile: profiles[s.binds.indexOf(a.bind)]!, snap: { key: a.key, conn: pick.conn, ws: pick.ws, name: pick.name, host: pick.host, path: pick.path } }));
  });
}

/** 这一项是颁发人本人直授给这把外接令牌的 (#1316 #1383): 记在别人名下 (机器主人不是颁发人) 的不算; 远端键相同, 或同接入同工作区。只有它给登录。 */
const directOf = (s: Source, a: Allowed, uid: string) => s.owner === uid && s.direct.some((d) => d.key === a.key || a.cands.some((c) => c.conn === d.conn && c.ws === d.ws));

/**
 * 收回已暴露的 (#1316 #1327): 这把外接令牌名下封存过 (清单, 网页指引能解出明文) 却落在非直授项上的连接令牌; 正连着的也收, 旧的不能再用。
 * 没封存的那把 (派活初始化时补发) 只在派活提示里给过一次, 不算暴露, 不动。
 */
async function revokeExposed(hub: HxoaHub, s: Source, links: LinkRow[], shut: WsCandidate[]): Promise<void> {
  await Promise.all(links.filter((l) => l.sealed && shut.some((c) => c.conn === l.conn && c.ws === (l.ws || s.binds[0]?.ws)) && tokOn(s.machines, l)).map((l) => revokeLink(hub, l)));
}

const EXPOSED_DONE = "exposed:swept:1327";

/**
 * 唤醒时扫已暴露的 (#1327): 没有任何直授的外接令牌名下封存过的连接令牌都收回, 不等它再查清单; 每次最多 TEMP_BATCH 把, 收完记标记, 之后唤醒只读一行。
 * 有直授的那些要按远端键判哪项是直授的, 留给清单当场收; 收不成的 (hxoad 离线) 记进待删, 由已有的补删接着做。
 */
export async function sweepExposed(hub: HxoaHub): Promise<void> {
  if (hub.mappings.flagged(EXPOSED_DONE)) return;
  const direct = hub.grantWs.grants();
  const todo = hub.mappings.sealedLinks().filter((l) => !direct.has(l.grant));
  for (const l of todo.slice(0, TEMP_BATCH)) await revokeLink(hub, l);
  if (todo.length <= TEMP_BATCH) hub.mappings.flag(EXPOSED_DONE);
}

/** true: 拿到签发队; { busy }: 没拿到, busy 是给 note 的原话。 */
type Mint = true | { busy: string };

async function itemsOf(core: Core, hub: HxoaHub, s: Source, x: { grant: CtxGrant; token: string; prompt?: string }, granted: boolean, mint: Mint = true): Promise<{ items: AgentWsItem[]; shown: string[] }> {
  const { list, picks, remote } = picksOf(s);
  const links = hub.mappings.linksByGrant(x.grant.id).filter((l) => l.owner === s.owner);
  const profiles = hxoaBindProfiles(s.binds);
  const shut = picks.filter((p) => !directOf(s, p.a, x.grant.uid)).flatMap((p) => p.a.cands);
  // 收回与 prune 只在拿到签发队时做: 和正在跑的那次签发并发收旧, 可能收掉它刚落下的
  const own = granted && mint === true;
  if (own) await revokeExposed(hub, s, links, shut);
  const items = await Promise.all(
    picks.map(async ({ a, pick, candidates }): Promise<AgentWsItem> => {
      // 和接入说明同一规则 (hxoaBindProfiles), 按这一项的第一个绑定取
      const profile = profiles[s.binds.indexOf(a.bind)]!;
      // 登录串只给直授的项 (#1316): 映射解析来的只列名称与状态, 只读接入拿不到可写的工作区登录
      const direct = directOf(s, a, x.grant.uid);
      const got = granted && direct ? await loginAt(core, hub, s, x, links, pick, mint) : null;
      const login = got && typeof got === "object" && !isMiss(got) ? got : null;
      const prompt = login && x.prompt === profile ? (await hub.of(s.owner).prompt(pick.conn, login.tok, timing.sideMs).catch(() => null))?.prompt : undefined;
      const r = remote.get(a.key);
      // 在线没登录必有原因 (#23186): 签发失败带原话, 没直授 / 没开工作区也明说, 不再静默只有名称
      const why = isMiss(got) ? got.why : typeof got === "string" ? got : !candidates.some((c) => c.online) ? "offline" : granted && !direct ? "undirect" : !granted && direct ? "ungranted" : null;
      const detail = isMiss(got) ? got.detail : why === "offline" ? machineWhy(s.machines, new Set(candidates.map((c) => c.conn))) : "";
      const note = [a.bind.note, why && sayPart(core.prompts, NOTES, why).trim() + (detail ? ` (${detail})` : "")].filter(Boolean).join("; ");
      return {
        key: a.key,
        name: pick.name,
        profile,
        ...(r ? { remote: r } : {}),
        ...(note ? { note } : {}),
        pick,
        candidates,
        ...(login ? { base: login.base, login: say(core.prompts, "agent-workspace-login", { profile, base: login.base, token: login.secret }).trim() } : {}),
        ...(prompt ? { prompt: say(core.prompts, "agent-workspace-prompt", { profile, prompt }).trim() } : {}),
      };
    }),
  );
  // 新令牌落下之后再收旧的; 一把都没给出时 prune 留最后一把
  if (own) await prune(hub, s, list, !items.some((w) => w.login), x.grant.id);
  if (own && s.mapping) hub.status.drop(s.mapping);
  const shown = new Set(picks.flatMap((p) => p.candidates.map((c) => c.conn)));
  return { items, shown: s.machines.filter((c) => shown.has(c.id)).map((c) => c.name) };
}

/** 一把外接令牌能用的逻辑工作区 (#749): 范围解析到的映射与主人直授的取并集, 同仓跨机器合一, 按全局机器顺序与在线挑一台; 有工作区权限的给登录, 点名的给 hxoad 提示词。 */
/** waitConn: 开通时传目标机, 只等它读完真状态。 */
export async function listFor(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; prompt?: string; waitConn?: string }): Promise<AgentWsList> {
  const t0 = Date.now();
  const sources = await sourcesOf(core, hub, x.grant, x.waitConn);
  if (!sources.length) return { workspaces: [], order: [], granted: false };
  const t1 = Date.now();
  const build = async (mint: Mint, tq: number): Promise<AgentWsList> => {
    const granted = wsGranted(core, x.grant, hub.mappings.linksByGrant(x.grant.id));
    const workspaces: AgentWsItem[] = [];
    const order: string[] = [];
    // 各账号 (机器主人) 互不相干, 并行列, 按原顺序合并 (#1660)
    for (const out of await Promise.all(sources.map((s) => itemsOf(core, hub, s, x, granted, mint)))) {
      workspaces.push(...out.items.filter((w) => !workspaces.some((y) => y.key === w.key)));
      order.push(...out.shown.filter((n) => !order.includes(n)));
    }
    spent(x.grant.id, { state: t1 - t0, queue: tq - t1, items: Date.now() - tq, mint: mint === true, logins: workspaces.filter((w) => w.login).length });
    return { workspaces, order, granted };
  };
  // 和映射补发令牌同一条队: 同一把外接令牌同时查两次, 或查时正好在补发, 都不重复建令牌。
  // 排队有上限 (#1660 续): 前面 (topUp 串着签发, 或另一次清单) 到 queueMs 还没完就不等, 先回清单, 缺登录的项 note 写明正在签发
  const run = topping.within(x.grant.id, timing.queueMs, () => build(true, Date.now()));
  // 总时长有上限 (#1660 续): 排上队后签发 / 收旧 / 提示词串起来最坏也可能过 CLI 的 120 秒; 读完状态起到 listMs 还没完就先回
  // 不签发的清单, 那次签发在队里接着做完 (成了落下登录, 下次查直接给)
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((ok) => (timer = setTimeout(() => ok("late"), Math.max(0, t1 + timing.listMs - Date.now()))));
  const got = await Promise.race([run, late]);
  if (timer) clearTimeout(timer);
  if (got === "late") {
    void run.catch((e: unknown) => console.warn(`hxoa: 授权 ${x.grant.id} 超时后接着做的签发失败: ${e instanceof Error ? e.message : String(e)}`));
    return build({ busy: `这次签发 ${timing.listMs / 1000} 秒还没做完, 先回清单` }, Date.now());
  }
  if (got) return got.ok;
  return build({ busy: `前面还有一次签发 ${timing.queueMs / 1000} 秒没做完, 这次先不排队` }, Date.now());
}

/** 清单分段计时 (#1660 续): 超过 slowMs 记一行, 线上看卡在读状态, 排队还是签发; 只写日志, 不进回包。 */
export const listLog = { slowMs: 3000, last: null as null | Record<string, number | boolean> };
function spent(grant: string, t: { state: number; queue: number; items: number; mint: boolean; logins: number }): void {
  listLog.last = t;
  const total = t.state + t.queue + t.items;
  if (total >= listLog.slowMs) console.warn(`hxoa: 授权 ${grant} 清单 ${total}ms (读状态 ${t.state}, 排签发队 ${t.queue}${t.mint ? "" : " 没排上"}, 列项与签发 ${t.items}), login ${t.logins} 条`);
}

/** 主人改了直授 (#749 切片 2): 不等 Agent 再查, 当场收回不再能用的连接令牌 (读不到状态的那台留着, 等下次)。 */
export async function reclaim(core: Core, hub: HxoaHub, grant: CtxGrant): Promise<void> {
  const sources = await sourcesOf(core, hub, grant);
  await topping.run(grant.id, async () => {
    for (const s of sources) {
      await prune(hub, s, picksOf(s).list, false, grant.id);
      if (s.mapping) hub.status.drop(s.mapping);
    }
  });
}

/** 浮窗用: 账号全部机器上的工作区按远端合并, 按全局机器顺序选机; 只读不建令牌。 */
export async function logicalOf(hub: HxoaHub, uid: string): Promise<{ machines: Machine[]; items: { key: string; remote?: string; pick: WsCandidate; candidates: WsCandidate[] }[] }> {
  const machines = await machinesOf(hub, uid);
  const { byKey, remote } = groups(machines);
  const rank = machines.map((c) => c.id);
  const items = [...byKey].flatMap(([key, cands]) => {
    const p = hxoaPick(cands, rank);
    const r = remote.get(key);
    return p ? [{ key, ...(r ? { remote: r } : {}), ...p }] : [];
  });
  return { machines, items };
}

/** 一把外接令牌经映射已经能用的逻辑键 (浮窗里锁住的那几项)。 */
export function mappedKeys(core: Core, hub: HxoaHub, grant: CtxGrant): string[] {
  return scopeMappings(core, hub, grant).flatMap((m) => m.binds.map(keyOf));
}

/**
 * #1774 已接入没挂上的自己补上: w: 范围以前接入时一律当没有映射, 工作区被跳过。干活的接入 (同 #20336 的规则), 还没开工作区标记, 没有直授也没有关联,
 * 范围里有颁发人名下的映射: 照接入时记颁发人直授并开标记, 这次清单就签发登录。主人收过勾的 (标记在) 与别人的机器不动。
 */
export async function healScope(core: Core, hub: HxoaHub, g: CtxGrant): Promise<CtxGrant> {
  if (g.scope.kind !== "workspace" || g.workspace || g.kind !== "cloud-user" || hub.grantWs.rows(g.id).length || hub.mappings.linksByGrant(g.id).length) return g;
  const binds = scopeMappings(core, hub, g).filter((m) => m.owner === g.uid).flatMap((m) => m.binds);
  if (!binds.length || !(await worksIn(core, g))) return g;
  const next: CtxGrant = { ...g, workspace: true };
  core.ctx.store.update(next);
  directAtIssue(hub, next, binds);
  return next;
}

export const LOGICAL_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.workspaces.prefetch": async (hub, jp, next, ctx) => {
    const out = await next();
    if (jp.input.done) return (settleDone(hub, jp.input.done), out);
    return { fetch: [...out.fetch, ...(await statePlan(ctx.core(), hub, jp.input.grant))] };
  },
  "agent.workspaces": async (hub, jp, next, ctx) => {
    const grant = await healScope(ctx.core(), hub, jp.input.grant);
    const out = await next();
    const mine = await listFor(ctx.core(), hub, { ...jp.input, grant });
    return { workspaces: [...out.workspaces, ...mine.workspaces], order: mine.order.length ? mine.order : out.order, granted: out.granted || mine.granted };
  },
};
