import { HXOA_LOCAL_KEY_PREFIX, hxoaBindProfiles, hxoaPick, hxoaPrimaryRemote, hxoaWsKey, withBinds, type AgentWsItem, type AgentWsList, type CtxGrant, type HxoaState, type Mapping, type WsCandidate, type WsBind } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { say, sayPart } from "../prompts/book";
import { grantPlace, withSnapshot } from "./mapping-api";
import type { LinkRow } from "./mapping";
import type { HxoaHub } from "./plugin";
import { labelOf, topping, wsGranted } from "./grant-link";

// 读一台 hxoad 的状态最多等这么久, 读不到就算它离线, 不拖慢整张列表
const STATE_MS = 6000;
const NOT_FOUND = 404;
const NOTES = "agent-workspace-notes";

type Machine = { id: string; name: string; state: HxoaState | null };

async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<null>((ok) => (timer = setTimeout(() => ok(null), ms)));
  return Promise.race([p.catch(() => null), late]).finally(() => clearTimeout(timer));
}

/** 账号全部接入按全局机器顺序, 各读一次状态 (并行)。 */
async function machinesOf(hub: HxoaHub, uid: string): Promise<Machine[]> {
  const svc = hub.of(uid);
  return Promise.all(hub.order.rank(uid).map(async (m) => ({ ...m, state: await within(svc.state(m.id), STATE_MS) })));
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

const dirName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase() ?? "";

/** 绑定没记远端键 (#749 之前建的映射) 而那台这次没读到: 在线机器上同名 (工作区名或目录名) 的有远端仓库只有一个时认它, 否则自成一组; 猜的不写回映射。 */
function keyOf(b: WsBind, read: Set<string>, byKey: Map<string, WsCandidate[]>): string {
  const own = b.key ?? hxoaWsKey(b.conn, { id: b.ws });
  if (b.key || read.has(b.conn)) return own;
  const names = new Set([b.name?.toLowerCase(), dirName(b.path ?? "")].filter((n): n is string => !!n));
  const hits = [...byKey].filter(([k, cs]) => !k.startsWith(HXOA_LOCAL_KEY_PREFIX) && cs.some((c) => names.has(c.name.toLowerCase()) || names.has(dirName(c.path))));
  return hits.length === 1 ? hits[0]![0] : own;
}

/** 可用集合 = 授权范围解析到的映射绑定, 换成逻辑键 (同仓去重); 绑定所在机器离线时按快照补一个离线候选。 */
function allowed(m: Mapping, machines: Machine[], byKey: Map<string, WsCandidate[]>, read: Set<string>): Allowed[] {
  const out: Allowed[] = [];
  for (const b of m.binds) {
    const key = keyOf(b, read, byKey);
    const cands = byKey.get(key) ?? [];
    const host = machines.find((x) => x.id === b.conn)?.name ?? b.host ?? b.conn;
    const own = cands.some((c) => c.conn === b.conn && c.ws === b.ws) ? [] : [{ conn: b.conn, host, ws: b.ws, name: b.name ?? b.ws, path: b.path ?? "", online: false }];
    const hit = out.find((a) => a.key === key);
    if (hit) hit.cands.push(...own.filter((c) => !hit.cands.some((x) => x.conn === c.conn && x.ws === c.ws)));
    else out.push({ key, bind: b, cands: [...cands, ...own] });
  }
  return out;
}

// #700 前迁来的关联没记工作区 (ws 空), 算映射的第一个绑定
const linkAt = (links: LinkRow[], c: Pick<WsCandidate, "conn" | "ws">, first: WsBind) => links.find((l) => l.conn === c.conn && (l.ws || first.ws) === c.ws);

async function revokeLink(hub: HxoaHub, l: Pick<LinkRow, "grant" | "conn" | "tok" | "owner">): Promise<void> {
  await hub
    .of(l.owner)
    .deleteToken(l.conn, l.tok)
    .catch((e: unknown) => (e instanceof ApiFail && e.status === NOT_FOUND ? undefined : hub.mappings.markUnrevoked(l.conn, l.tok, l.owner)));
  hub.mappings.dropLink(l.grant, l.conn, l.tok);
}

/**
 * 撤掉的才收回: 这次读到了那台的状态, 关联的 (接入, 工作区) 既不是现有绑定, 也不在可用集合的任何候选里; 读不到状态 (离线, 超时, 报错) 的那台一律保留。
 * 这次一把登录都没给出 (新机器离线, 建令牌失败) 时不把关联删空, 留最后一把, 等给出新登录的那次再收。
 */
async function prune(hub: HxoaHub, m: Mapping, links: LinkRow[], keep: Allowed[], read: Set<string>, gave: boolean): Promise<void> {
  const used = (l: LinkRow) => m.binds.some((b) => b.conn === l.conn && b.ws === (l.ws || m.binds[0]!.ws)) || keep.some((a) => a.cands.some((c) => c.conn === l.conn && c.ws === l.ws));
  const gone = links.filter((l) => read.has(l.conn) && !used(l));
  for (const l of !gave && gone.length === links.length ? gone.slice(0, -1) : gone) await revokeLink(hub, l);
}

/** 这把连接令牌 hxoad 现在看它在线 (Agent 正连着)。 */
const inUse = (machines: Machine[], l: Pick<LinkRow, "conn" | "tok">) => machines.some((c) => c.id === l.conn && c.state?.workspaces.some((w) => w.tokens.some((t) => t.id === l.tok && t.online)));

type Login = { base: string; secret: string; tok: string };

/**
 * 挑中的机器上没有它的连接令牌就建一把 (只在线时), 用外接令牌明文封好记进关联; 封存的解不开时不换新的, 返回 "unsealed" 让调用方说明。
 * 没封存的旧令牌 (转发, 派活时补发) 正连着时也不换: 换了它正在跑的会话当场断, 新令牌的身份名与工作树分支 (hxoad 按 标签-令牌 id 起) 也会变; 返回 "inuse", 等它下线再换。
 */
async function loginAt(core: Core, hub: HxoaHub, m: Mapping, x: { grant: CtxGrant; token: string }, links: LinkRow[], pick: WsCandidate, machines: Machine[]): Promise<Login | "unsealed" | "inuse" | null> {
  const l = linkAt(links, pick, m.binds[0]!);
  if (l?.sealed) {
    const secret = await unseal(x.token, l.sealed).catch(() => null);
    if (secret) return { base: l.base, secret, tok: l.tok };
    console.warn(`hxoa: 授权 ${x.grant.id} 在接入 ${l.conn} 上封存的连接令牌解不开, 不换新的`);
    return "unsealed";
  }
  if (l && inUse(machines, l)) return "inuse";
  if (!pick.online) return null;
  const t = await hub.of(m.owner).issueToken(pick.conn, pick.ws, labelOf(x.grant)).catch(() => null);
  if (!t) return null;
  const row = { grant: x.grant.id, conn: pick.conn, tok: t.id, ws: pick.ws, owner: m.owner };
  hub.mappings.link({ ...row, base: t.base, sealed: await seal(x.token, t.secret) }, m.owner);
  // 建令牌那几秒里外接令牌被吊销了: 吊销读关联时还没有这一行, 这里收回
  if (!core.ctx.store.grant(x.grant.id)) {
    await revokeLink(hub, row);
    return null;
  }
  // 转发与派活补发的那把没封存 (明文只给了那一次): 新的落下后再收回旧的
  if (l) await revokeLink(hub, l);
  return { base: t.base, secret: t.secret, tok: t.id };
}

/** 一把外接令牌能用的逻辑工作区 (#749): 范围解析到的映射, 同仓跨机器合一, 按全局机器顺序与在线挑一台; 有工作区权限的给登录, 点名的给 hxoad 提示词。 */
export async function listFor(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; prompt?: string }): Promise<AgentWsList> {
  const place = grantPlace(core, x.grant.scope);
  const hit = place ? hub.mappings.resolve(place)?.mapping : undefined;
  if (!hit) return { workspaces: [], order: [], granted: false };
  const machines = await machinesOf(hub, hit.owner);
  const m = learnKeys(hub, await withSnapshot(hub, hit), machines);
  const rank = machines.map((c) => c.id);
  const read = new Set(machines.filter((c) => c.state).map((c) => c.id));
  const { byKey, remote } = groups(machines);
  const list = allowed(m, machines, byKey, read);
  const bindProfiles = hxoaBindProfiles(m.binds);
  const bound = (c: WsCandidate) => m.binds.some((b) => b.conn === c.conn && b.ws === c.ws);
  // 和映射补发令牌同一条队: 同一把外接令牌同时查两次, 或查时正好在补发, 都不重复建令牌
  return topping.run(x.grant.id, async () => {
    const links = hub.mappings.linksByGrant(x.grant.id);
    const granted = wsGranted(core, x.grant, links);
    const picks = list.flatMap((a) => {
      const p = hxoaPick(a.cands, rank, bound);
      return p ? [{ a, ...p }] : [];
    });
    const workspaces = await Promise.all(
      picks.map(async ({ a, pick, candidates }): Promise<AgentWsItem> => {
        // 和接入说明同一规则 (hxoaBindProfiles), 按这一项的第一个绑定取
        const profile = bindProfiles[m.binds.indexOf(a.bind)]!;
        const got = granted ? await loginAt(core, hub, m, x, links, pick, machines) : null;
        const login = typeof got === "object" ? got : null;
        const prompt = login && x.prompt === profile ? (await hub.of(m.owner).prompt(pick.conn, login.tok).catch(() => null))?.prompt : undefined;
        const r = remote.get(a.key);
        const why = typeof got === "string" ? got : !candidates.some((c) => c.online) ? "offline" : null;
        const note = [a.bind.note, why && sayPart(core.prompts, NOTES, why).trim()].filter(Boolean).join("; ");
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
    if (granted) await prune(hub, m, hub.mappings.linksByGrant(x.grant.id), list, read, workspaces.some((w) => w.login));
    if (granted) hub.status.drop(m);
    const shown = new Set(picks.flatMap((p) => p.candidates.map((c) => c.conn)));
    return { workspaces, order: machines.filter((c) => shown.has(c.id)).map((c) => c.name), granted };
  });
}

export const LOGICAL_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.workspaces": async (hub, jp, next, ctx) => {
    const out = await next();
    const mine = await listFor(ctx.core(), hub, jp.input);
    return { workspaces: [...out.workspaces, ...mine.workspaces], order: mine.order.length ? mine.order : out.order, granted: out.granted || mine.granted };
  },
};
