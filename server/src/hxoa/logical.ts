import { hxoaPick, hxoaPrimaryRemote, hxoaProfiles, hxoaWsKey, type AgentWsItem, type AgentWsList, type CtxGrant, type HxoaState, type Mapping, type WsCandidate, type WsBind } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { say } from "../prompts/book";
import { grantPlace, withSnapshot } from "./mapping-api";
import type { LinkRow } from "./mapping";
import type { HxoaHub } from "./plugin";
import { labelOf, topping } from "./grant-link";

// 读一台 hxoad 的状态最多等这么久, 读不到就算它离线, 不拖慢整张列表
const STATE_MS = 6000;
const NOT_FOUND = 404;
const NOTE_OFFLINE = "这几台机器现在都连不上, 等它上线再查";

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

// 读到过的 (接入, 工作区) → 逻辑键; 那台离线时用它认绑定, 只在内存, 进程重启后离线的那台按自己一组
const seenKeys = new Map<string, string>();
const wsId = (conn: string, ws: string) => `${conn}\n${ws}`;

/** 全部在线机器的工作区按逻辑键分组 (在线的才进候选)。 */
function groups(machines: Machine[]): { byKey: Map<string, WsCandidate[]>; remote: Map<string, string> } {
  const byKey = new Map<string, WsCandidate[]>();
  const remote = new Map<string, string>();
  for (const m of machines) {
    for (const w of m.state?.workspaces ?? []) {
      const key = hxoaWsKey(m.id, w);
      seenKeys.set(wsId(m.id, w.id), key);
      const r = hxoaPrimaryRemote(w.remotes ?? []);
      if (r && !remote.has(key)) remote.set(key, r.url);
      byKey.set(key, [...(byKey.get(key) ?? []), { conn: m.id, host: m.name, ws: w.id, name: w.name || w.path, path: w.path, online: true }]);
    }
  }
  return { byKey, remote };
}

type Allowed = { key: string; bind: WsBind; cands: WsCandidate[] };

/** 可用集合 = 授权范围解析到的映射绑定, 换成逻辑键 (同仓去重); 绑定所在机器离线时按快照补一个离线候选。 */
function allowed(m: Mapping, machines: Machine[], byKey: Map<string, WsCandidate[]>): Allowed[] {
  const out: Allowed[] = [];
  for (const b of m.binds) {
    const key = seenKeys.get(wsId(b.conn, b.ws)) ?? hxoaWsKey(b.conn, { id: b.ws });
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

/** 撤掉的: 关联的 (接入, 工作区) 既不是现有绑定, 也不在可用集合的任何候选里, 收回连接令牌。 */
async function prune(hub: HxoaHub, m: Mapping, links: LinkRow[], keep: Allowed[]): Promise<LinkRow[]> {
  const ok = (l: LinkRow) => m.binds.some((b) => b.conn === l.conn && b.ws === (l.ws || m.binds[0]!.ws)) || keep.some((a) => a.cands.some((c) => c.conn === l.conn && c.ws === l.ws));
  const live: LinkRow[] = [];
  for (const l of links) {
    if (ok(l)) {
      live.push(l);
      continue;
    }
    await hub
      .of(l.owner)
      .deleteToken(l.conn, l.tok)
      .catch((e: unknown) => (e instanceof ApiFail && e.status === NOT_FOUND ? undefined : hub.mappings.markUnrevoked(l.conn, l.tok, l.owner)));
    hub.mappings.dropLink(l.grant, l.conn, l.tok);
  }
  return live;
}

/** 挑中的机器上没有它的连接令牌就建一把 (只在线时), 用外接令牌明文封好记进关联; 返回密钥与地址。 */
async function loginAt(hub: HxoaHub, m: Mapping, grant: CtxGrant, token: string, links: LinkRow[], pick: WsCandidate): Promise<{ base: string; secret: string; tok: string } | null> {
  const l = linkAt(links, pick, m.binds[0]!);
  const secret = l?.sealed ? await unseal(token, l.sealed).catch(() => null) : null;
  if (l && secret) return { base: l.base, secret, tok: l.tok };
  if (!pick.online) return null;
  // 转发与派活补发的那把没封存 (明文只给了那一次): 换一把能封存的, 旧的收回
  if (l) {
    await hub.of(l.owner).deleteToken(l.conn, l.tok).catch(() => hub.mappings.markUnrevoked(l.conn, l.tok, l.owner));
    hub.mappings.dropLink(l.grant, l.conn, l.tok);
  }
  const t = await hub.of(m.owner).issueToken(pick.conn, pick.ws, labelOf(grant)).catch(() => null);
  if (!t) return null;
  hub.mappings.link({ grant: grant.id, conn: pick.conn, tok: t.id, ws: pick.ws, base: t.base, sealed: await seal(token, t.secret) }, m.owner);
  return { base: t.base, secret: t.secret, tok: t.id };
}

/** 一把外接令牌能用的逻辑工作区 (#749): 范围解析到的映射, 同仓跨机器合一, 按全局机器顺序与在线挑一台; 有工作区权限的给登录, 点名的给 hxoad 提示词。 */
export async function listFor(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; prompt?: string }): Promise<AgentWsList> {
  const place = grantPlace(core, x.grant.scope);
  const hit = place ? hub.mappings.resolve(place)?.mapping : undefined;
  if (!hit) return { workspaces: [], order: [], granted: false };
  const m = await withSnapshot(hub, hit);
  const machines = await machinesOf(hub, m.owner);
  const rank = machines.map((c) => c.id);
  const { byKey, remote } = groups(machines);
  const list = allowed(m, machines, byKey);
  // 和映射补发令牌同一条队: 同一把外接令牌同时查两次, 或查时正好在补发, 都不重复建令牌
  return topping.run(x.grant.id, async () => {
    const before = hub.mappings.linksByGrant(x.grant.id);
    const granted = before.length > 0;
    const links = granted ? await prune(hub, m, before, list) : [];
    const picks = list.flatMap((a) => {
      const p = hxoaPick(a.cands, rank);
      return p ? [{ a, ...p }] : [];
    });
    const profiles = hxoaProfiles(picks.map((p) => ({ key: p.a.key, name: p.pick.name })));
    const workspaces = await Promise.all(
      picks.map(async ({ a, pick, candidates }, i): Promise<AgentWsItem> => {
        const profile = profiles[i]!;
        const login = granted ? await loginAt(hub, m, x.grant, x.token, links, pick) : null;
        const prompt = login && x.prompt === profile ? (await hub.of(m.owner).prompt(pick.conn, login.tok).catch(() => null))?.prompt : undefined;
        const r = remote.get(a.key);
        return {
          key: a.key,
          name: pick.name,
          profile,
          ...(r ? { remote: r } : {}),
          ...(a.bind.note ? { note: a.bind.note } : !candidates.some((c) => c.online) ? { note: NOTE_OFFLINE } : {}),
          pick,
          candidates,
          ...(login ? { base: login.base, login: say(core.prompts, "agent-workspace-login", { profile, base: login.base, token: login.secret }).trim() } : {}),
          ...(prompt ? { prompt: say(core.prompts, "agent-workspace-prompt", { profile, prompt }).trim() } : {}),
        };
      }),
    );
    if (granted) hub.status.drop(m);
    return { workspaces, order: machines.map((c) => c.name), granted };
  });
}

export const LOGICAL_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.workspaces": async (hub, jp, next, ctx) => {
    const out = await next();
    const mine = await listFor(ctx.core(), hub, jp.input);
    return { workspaces: [...out.workspaces, ...mine.workspaces], order: mine.order.length ? mine.order : out.order, granted: out.granted || mine.granted };
  },
};
