import {
  HXOA_KIND_ADMIN,
  MAPPING_BINDS_MAX,
  hxoaInitRepo,
  hxoaParentDir,
  hxoaRemoteKey,
  hxoaRepointOrigin,
  hxoaWsKey,
  withBinds,
  type AgentWsItem,
  type CtxGrant,
  type CtxProvisionReq,
  type CtxProvisionStep,
  type CtxProvisioned,
  type HxoaGrantWs,
  type HxoaRemote,
  type Mapping,
  type MappingScope,
  type WsBind,
} from "@hx-aioa/protocol";
import { randomId } from "../auth";
import { CODE_BAD_REQUEST, CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { refreshScope } from "../repo/points";
import { isUp, listFor, timing } from "./logical";
import { mappingAllowed } from "./mapping-api";
import type { HxoaHub } from "./plugin";
import { dropPush, ensurePush } from "./push";

// 开通工作区 (#1212): 外接令牌带 provision 时, 以颁发人的管理令牌在他的机器上建目录, 登记成工作区, 直授给这把令牌, 按需并进项目映射; 每项回一条核验
const MAPPING_ID_PREFIX = "map_";
const NAME_TAKEN = "已经有叫";
const bad = (t: string) => new ApiFail(400, CODE_BAD_REQUEST, t);
const conflict = (t: string) => new ApiFail(409, CODE_CONFLICT, t);
const step = (id: CtxProvisionStep["id"], ok: boolean, note: string): CtxProvisionStep => ({ id, ok, note });
const lower = (s: string) => s.toLowerCase();
const repoUrl = (repo: string) => `https://github.com/${repo}`;

/** near 认它已能用的一个工作区: 名字, HXOA_PROFILE 或逻辑键 (不分大小写); 只能用一个时可省。 */
function nearOf(list: AgentWsItem[], near: string | undefined): AgentWsItem {
  if (!near) {
    if (list.length === 1) return list[0]!;
    throw bad(list.length ? `要 near: 新工作区建在哪个工作区旁边, 你能用的有 ${list.map((w) => w.name).join(", ")}` : "你还没有能用的工作区, 先请接入人勾一个给你, 新工作区建在它旁边");
  }
  const hit = list.find((w) => [w.name, w.profile, w.key].some((x) => lower(x) === lower(near)));
  if (!hit) throw bad(`near "${near}" 不是你能用的工作区; 能用的有 ${list.map((w) => w.name).join(", ") || "(无)"}`);
  return hit;
}

/** 项目: j:... 或项目名; 要在令牌范围里 (本工作区或就是这个项目), 颁发人还得能改它的映射。 */
function projectScope(core: Core, g: CtxGrant, ask: string): MappingScope {
  const all = core.projects.projects();
  const p = ask.startsWith("j:") ? core.projects.project(ask) : (all.find((x) => x.name === ask) ?? null);
  if (!p) throw bad(`没有项目 "${ask}"`);
  const inScope = (g.scope.kind === "workspace" && g.scope.id === p.workspace) || (g.scope.kind === "project" && g.scope.id === p.id);
  if (!inScope) throw bad(`项目「${p.name}」不在你的范围里; 要并进它的映射, 请接入人把你的范围改成本项目或本工作区`);
  const scope: MappingScope = { kind: "project", id: p.id as `j:${string}` };
  if (!mappingAllowed(core, g.uid, { act: "mapping.set", scope })) throw bad(`接入人不是项目「${p.name}」的管理员, 改不了它的映射`);
  return scope;
}

/**
 * 把新工作区并进项目映射: 已有映射追加绑定 (同一主人才行), 没有就建; 同 PUT /mapping 的推送登记与继承仓库重算。
 * 同一台上同名或同逻辑键、但工作区已经不在那台的旧绑定 (上次开到一半或清理后留下的) 换成这次的, 不留指向没了的工作区的错映射;
 * 同一工作区的绑定仓库或名字变了也照这次的改。
 */
async function joinMapping(core: Core, hub: HxoaHub, owner: string, scope: MappingScope, bind: WsBind, base: string, live: ReadonlySet<string>, oldKey?: string): Promise<string> {
  const old = hub.mappings.get(scope);
  if (old && old.owner !== owner) throw conflict("这个项目的工作区映射是别人建的, 只能由他加");
  // 改了 origin 的那个工作区的旧键 (oldKey) 下、已不在那台的绑定也算旧的
  const stale = (b: WsBind) => b.conn === bind.conn && b.ws !== bind.ws && !live.has(b.ws) && (b.key === bind.key || (!!oldKey && b.key === oldKey) || lower(b.name ?? "") === lower(bind.name ?? ""));
  const same = (b: WsBind) => b.conn === bind.conn && b.ws === bind.ws;
  const prev = old?.binds ?? [];
  const hit = prev.find(same);
  const dropped = prev.filter(stale).length;
  // 同一工作区重复绑了几条 (之前的开通留下的) 也重写成一条
  if (hit && !dropped && prev.filter(same).length === 1 && hit.key === bind.key && hit.remote === bind.remote && hit.name === bind.name) return "已在项目映射里";
  if (!hit && !dropped && prev.some((b) => b.key === bind.key)) throw conflict(`项目映射里已有同一仓库的另一个工作区, 不重复加; 请接入人在映射里看一下`);
  const binds = [...prev.filter((b) => !stale(b) && !same(b)), bind];
  if (binds.length > MAPPING_BINDS_MAX) throw conflict(`项目映射最多 ${MAPPING_BINDS_MAX} 个工作区`);
  const mapping: Mapping = withBinds({ id: randomId(MAPPING_ID_PREFIX), scope, owner, created: Date.now() }, binds);
  if (old) hub.status.drop(old);
  hub.mappings.put(mapping);
  await ensurePush(hub, owner, bind.conn, base, mapping.created, true);
  if (old) await dropPush(hub, old);
  await refreshScope(core, scope);
  const fixed = dropped ? `, 换掉 ${dropped} 个指向已不在的工作区的旧绑定` : hit ? ", 更新了它的绑定" : "";
  return (old ? `已加进项目映射 (共 ${mapping.binds.length} 个工作区)` : "已建项目映射") + fixed;
}

type Made = { conn: string; ws: string; host: string; path: string; key: string; existed: boolean; reused?: boolean; live: Set<string>; beat?: boolean; oldKey?: string; note?: string };
type Seen = { workspaces: { id: string; name: string; path: string; remotes?: HxoaRemote[] }[]; beat?: boolean };

// 开通自己建的目录与工作区记一笔 (按接入): 同名重跑认得出是自己上次的半成品, 接着配齐; 没记过的别人的东西照旧不收编
const madeDir = (conn: string, path: string) => `prov:dir:${conn}:${path}`;
const madeWs = (conn: string, ws: string) => `prov:ws:${conn}:${ws}`;

function childPath(parent: string, dir: string): string {
  const sep = parent.includes("\\") && !parent.includes("/") ? "\\" : "/";
  return parent.endsWith(sep) ? parent + dir : parent + sep + dir;
}

/**
 * 读那台的真状态: 开通是主动等的操作, 等够 timing.provisionMs (check 只等 timing.stateMs)。
 * 读不到但推送心跳新鲜 (#1212 线上: vps 心跳在, 状态读得慢) 就按心跳报的工作区接着开, 不判离线; 都没有才 409, 原因原样带上。
 */
async function stateFor(hub: HxoaHub, uid: string, conn: string, host: string, name: string, ms: number): Promise<Seen> {
  try {
    return await hub.of(uid).state(conn, ms);
  } catch (e) {
    const beat = hub.live.beatList(conn, Date.now());
    if (beat) return { workspaces: beat.map((w) => ({ ...w, path: "" })), beat: true };
    throw conflict(`「${name}」所在的 ${host} 现在连不上, 推送心跳也没有, 等它上线再开 (${e instanceof Error ? e.message : String(e)})`);
  }
}

/**
 * 同级已有同名目录时认不认领: 别的工作区登记在这个路径上的不认; 开通自己上次建的认; 不是 git 仓库的 (上次开到一半留下的空目录) 认;
 * 已经是 git 仓库又不是开通建的, 是别人的项目, 不收编。
 */
async function adoptable(hub: HxoaHub, uid: string, conn: string, path: string, taken: boolean): Promise<boolean> {
  if (taken) return false;
  if (hub.mappings.flagged(madeDir(conn, path))) return true;
  const b = await hub.of(uid).browse(conn, path).catch(() => null);
  return !!b && !b.git;
}

/** 改完 origin 等 hxoad 重读远端 (hello 触发, 后台读): 最多看 REMOTE_TRIES 次, 状态里的键对上才算; 清单按状态算键, 没对上会和旧键并成一条。 */
const REMOTE_TRIES = 6;
const REMOTE_GAP_MS = 500;
async function remoteSeen(hub: HxoaHub, uid: string, conn: string, ws: string, key: string): Promise<boolean> {
  for (let i = 0; i < REMOTE_TRIES; i++) {
    const w = (await hub.of(uid).state(conn, timing.stateMs).catch(() => null))?.workspaces.find((x) => x.id === ws);
    if (w && hxoaWsKey(conn, w) === key) return true;
    await new Promise((ok) => setTimeout(ok, REMOTE_GAP_MS));
  }
  return false;
}

/** 建目录并登记工作区; 同名工作区是自己的 (直授, 映射里, 或开通建的) 就接着配, 同名目录是上次的半成品就认领再建库; 别人的同名目录或工作区不收编。 */
async function makeWorkspace(hub: HxoaHub, g: CtxGrant, req: CtxProvisionReq, near: AgentWsItem, usable: AgentWsItem[]): Promise<Made | null> {
  const svc = hub.of(g.uid);
  const conn = near.pick.conn;
  if (!svc.conns().some((r) => r.id === conn && r.kind === HXOA_KIND_ADMIN)) throw bad(`「${near.name}」所在的机器不是接入人自己的, 只能建在他的机器上`);
  const host = near.pick.host;
  // 不看列表里的在线标记 (读状态 6 秒超时就标离线): 直接等真状态, 读到就是在线 (#1212 线上: vps 心跳在却被挡)
  const state = await stateFor(hub, g.uid, conn, host, near.name, req.check ? timing.stateMs : timing.provisionMs);
  const parent = hxoaParentDir(near.pick.path);
  const live = new Set(state.workspaces.map((w) => w.id));
  const key = req.repo ? (hxoaRemoteKey(repoUrl(req.repo)) ?? "") : "";
  const same = state.workspaces.find((w) => lower(w.name) === lower(req.name));
  if (same) {
    const mine =
      hub.mappings.flagged(madeWs(conn, same.id)) ||
      hub.grantWs.rows(g.id).some((r) => r.conn === conn && r.ws === same.id) ||
      usable.some((w) => w.candidates.some((c) => c.conn === conn && c.ws === same.id));
    if (!mine) throw conflict(`${host} 上已有叫 ${req.name} 的工作区, 不收编; 换个名字, 或请接入人勾给你`);
    // 只靠心跳时不知道它的 origin, 当作可能不对, 照样去对一遍 (命令幂等)
    const has = state.beat ? "" : hxoaWsKey(conn, same);
    const base = { conn, ws: same.id, host, path: same.path || childPath(parent, req.name), existed: true, live, ...(state.beat ? { beat: true } : {}) };
    if (!key || has === key) return { ...base, key: key || has };
    if (req.check) return { ...base, key: has || key, ...(has ? { note: `它的 origin 指向 ${has}, 不是 ${key}` } : {}) };
    // 重跑给了仓库而它的 origin 不是 (#1212 线上: e2e-prov-y 挂着 e2e-prov-x): origin 改成这次的, 清单的键与 profile 跟着走;
    // 开通记下的直接改, 没记下的 (标记之前建的) 只改提交不超过 1 个的空仓库, 真项目不动
    const cmd = hxoaRepointOrigin(`${repoUrl(req.repo!)}.git`, !hub.mappings.flagged(madeWs(conn, same.id)));
    if (!cmd) throw bad(`仓库地址不能交给 git: ${req.repo}`);
    const out = await svc.runIn(conn, same.id, cmd, "没改 origin", true).catch((e: unknown) => (e instanceof ApiFail && e.status === 502 ? e : Promise.reject(e)));
    if (out instanceof ApiFail) return { ...base, key: has || key, note: out.message };
    const was = hxoaRemoteKey(out.trim().split("\n").pop() ?? "") ?? (has || undefined);
    hub.mappings.flag(madeWs(conn, same.id));
    const seen = state.beat ? true : await remoteSeen(hub, g.uid, conn, same.id, key);
    const lag = seen ? "" : "; hxoad 还没重读远端, 半分钟后 hxaioa workspaces 再看";
    return { ...base, key, ...(was && was !== key ? { oldKey: was, note: `origin 从 ${was} 改成 ${key}${lag}` } : { note: `origin 已是 ${key}${lag}` }) };
  }
  if (req.check) return null;
  const remote = req.repo ? `${repoUrl(req.repo)}.git` : "";
  const cmd = hxoaInitRepo(remote || undefined);
  if (!cmd) throw bad(`仓库地址不能交给 git: ${remote}`);
  let path: string;
  let reused = false;
  try {
    path = (await svc.mkdir(conn, parent, req.name)).path || childPath(parent, req.name);
  } catch (e) {
    if (!(e instanceof ApiFail) || !e.message.includes(NAME_TAKEN)) throw e;
    path = childPath(parent, req.name);
    if (!(await adoptable(hub, g.uid, conn, path, state.workspaces.some((w) => w.path === path || (state.beat && lower(w.name) === lower(req.name)))))) throw conflict(`${host} 的 ${parent} 下已有 ${req.name}, 是别人的 git 仓库或别的工作区, 不收编; 换个名字`);
    reused = true;
  }
  hub.mappings.flag(madeDir(conn, path));
  // workers 要求工作区是 git 仓库 (#1212 线上实测): 先按非 worker 登记, 建库 (有远端先 clone, 否则 init + 空提交, 已是仓库就跳过), 再开 workers; 失败撤掉登记, 目录留着下次接着用
  const { id } = await svc.materialize(conn, { parent, dir: req.name, name: req.name, remote, workers: true, cmd, path });
  hub.mappings.flag(madeWs(conn, id));
  live.add(id);
  hub.live.noteWs(conn, { id, name: req.name });
  return { conn, ws: id, host, path, key: key || hxoaWsKey(conn, { id }), existed: false, live, ...(state.beat ? { beat: true } : {}), ...(reused ? { reused } : {}) };
}

/** 直授给这把令牌 (#749 切片 2 的同一张表), 勾选人记颁发人。 */
function grantTo(hub: HxoaHub, g: CtxGrant, m: Made, name: string): boolean {
  const rows = hub.grantWs.rows(g.id);
  if (rows.some((r) => r.conn === m.conn && r.ws === m.ws && r.key === m.key)) return false;
  // 同逻辑键的旧直授 (上次开通的工作区已被清掉) 与同一工作区旧键的那行换成这次的, 一把令牌一个键只授一个
  const keep: HxoaGrantWs[] = rows.filter((r) => r.key !== m.key && !(r.conn === m.conn && r.ws === m.ws)).map(({ key, conn, ws, name: n, host, path }) => ({ key, conn, ws, name: n, host, path }));
  hub.grantWs.set(g.id, g.uid, [...keep, { key: m.key, conn: m.conn, ws: m.ws, name, host: m.host, path: m.path }]);
  return true;
}

// 同一主人同名的开通排队跑 (#1212 线上: 客户端超时重发, 两次并发一个建成一个报错, 留下对不上的映射); 后一次看到前一次的结果按重跑走
const running = new Map<string, Promise<unknown>>();

function serial<T>(k: string, fn: () => Promise<T>): Promise<T> {
  const prev = running.get(k) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const tail = next.catch(() => undefined);
  running.set(k, tail);
  void tail.then(() => running.get(k) === tail && running.delete(k));
  return next;
}

export function provisionOn(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; req: CtxProvisionReq; base: string }): Promise<Omit<CtxProvisioned, "name">> {
  // check 只读不写, 不排在正在建库 (clone 可能几分钟) 的那次后面, 也不等慢机器 (#1212 线上: check 超时)
  if (x.req.check) return checkOnce(core, hub, x);
  const k = `${x.grant.uid}\n${lower(x.req.name)}`;
  return serial(k, () => (x.req.drop ? dropOnce(core, hub, x.grant, x.req.name) : provisionOnce(core, hub, x)));
}

// 只在工作区根目录里删它自己 (名字已按 PROVISION_NAME_RE 校验过, 不含引号与路径分隔)
const rmSelf = (name: string) => `n='${name}'; [ "$(basename "$PWD")" = "$n" ] && cd .. && rm -rf -- "$n" && echo removed`;

/** 接入人的机器上, 开通建的 (记过账的) 同名工作区; 读不到状态的那台跳过并记下 (上次没读到又不在线的只短探, #1980)。 */
async function madeNamed(hub: HxoaHub, uid: string, name: string): Promise<{ hit?: { conn: string; host: string; ws: string; path: string }; missed: string[] }> {
  const svc = hub.of(uid);
  const missed: string[] = [];
  for (const c of svc.conns().filter((r) => r.kind === HXOA_KIND_ADMIN)) {
    const r = await hub.down.read(c.id, { ms: timing.stateMs, probe: timing.probeMs }, (t) => svc.state(c.id, t), isUp(hub, c.id));
    const st = "ok" in r ? r.ok : null;
    if (!st) {
      missed.push(c.name);
      continue;
    }
    const w = st.workspaces.find((x) => lower(x.name) === lower(name) && hub.mappings.flagged(madeWs(c.id, x.id)));
    if (w) return { hit: { conn: c.id, host: c.name, ws: w.id, path: w.path }, missed };
  }
  return { missed };
}

/** 项目映射里指向这个工作区的绑定去掉, 一个不剩的映射整条删; 回改了几条映射。 */
async function unbind(core: Core, hub: HxoaHub, conn: string, ws: string): Promise<number> {
  let n = 0;
  for (const m of hub.mappings.all()) {
    const binds = m.binds.filter((b) => !(b.conn === conn && b.ws === ws));
    if (binds.length === m.binds.length) continue;
    hub.status.drop(m);
    if (binds.length) hub.mappings.put(withBinds({ ...m, created: Date.now() }, binds));
    else hub.mappings.clear(m.scope);
    await dropPush(hub, m);
    await refreshScope(core, m.scope);
    n++;
  }
  return n;
}

/**
 * drop (#1327): 清掉开通留下的, 只收开通自己建的 (记过账的) 那个工作区: 它上面的连接令牌, 指向它的直授与映射绑定, hxoad 上的登记, 开通建的目录;
 * 别人的同名工作区或目录不动。找不到 (已清过) 就各项照实回, 重跑幂等。
 */
async function dropOnce(core: Core, hub: HxoaHub, g: CtxGrant, name: string): Promise<Omit<CtxProvisioned, "name">> {
  const { hit, missed } = await madeNamed(hub, g.uid, name);
  const away = missed.length ? `; ${missed.join(", ")} 这次连不上, 没看` : "";
  if (!hit) return { steps: [step("workspace", true, `没有开通建的 ${name}, 不用清${away}`)] };
  const svc = hub.of(g.uid);
  const links = hub.mappings.linksOnWs(hit.conn, hit.ws);
  for (const l of links) {
    await svc.deleteToken(l.conn, l.tok).catch(() => hub.mappings.markUnrevoked(l.conn, l.tok, l.owner));
    hub.mappings.dropLink(l.grant, l.conn, l.tok);
  }
  const grants = hub.grantWs.dropWs(hit.conn, hit.ws);
  const maps = await unbind(core, hub, hit.conn, hit.ws);
  const dir = hub.mappings.flagged(madeDir(hit.conn, hit.path)) ? await svc.runIn(hit.conn, hit.ws, rmSelf(name), "没删目录").then(() => "目录已删", (e: unknown) => `目录没删: ${e instanceof Error ? e.message : String(e)}`) : "目录不是开通建的, 留着";
  await svc.deleteWorkspace(hit.conn, hit.ws);
  hub.mappings.unflagOne(madeWs(hit.conn, hit.ws));
  hub.mappings.unflagOne(madeDir(hit.conn, hit.path));
  return {
    host: hit.host,
    path: hit.path,
    steps: [
      step("workspace", true, `已从 ${hit.host} 撤掉登记; ${dir}`),
      step("grant", true, grants ? `去掉 ${grants} 条直授` : "没有直授"),
      step("mapping", true, maps ? `改了 ${maps} 条项目映射` : "不在项目映射里"),
      step("login", true, links.length ? `收回 ${links.length} 把连接令牌` : "上面没有连接令牌"),
    ],
  };
}

/** 只核验: 读状态只等 timing.stateMs, 连不上也回各项 ✗ 和原因, 不抛 409。 */
async function checkOnce(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; req: CtxProvisionReq; base: string }): Promise<Omit<CtxProvisioned, "name">> {
  const { grant: g, req } = x;
  const list = await listFor(core, hub, { grant: g, token: x.token });
  const already = list.workspaces.find((w) => lower(w.name) === lower(req.name));
  const near = already ?? nearOf(list.workspaces, req.near);
  let made: Made | null;
  try {
    made = await makeWorkspace(hub, g, req, near, list.workspaces);
  } catch (e) {
    if (!(e instanceof ApiFail) || e.status !== 409) throw e;
    return { steps: [step("workspace", false, e.message)] };
  }
  if (!made) return { steps: [step("workspace", false, `还没开通: ${near.pick.host} 上没有 ${req.name}`)] };
  const steps: CtxProvisionStep[] = [step("workspace", true, `已有 ${made.host}:${made.path}`)];
  const granted = !!already || hub.grantWs.rows(g.id).some((r) => r.conn === made.conn && r.ws === made.ws);
  steps.push(step("grant", granted, granted ? "你能用它" : "没授给你"));
  if (req.project) {
    const m = hub.mappings.get(projectScope(core, g, req.project));
    const mine = m?.binds.filter((b) => b.conn === made.conn && (b.ws === made.ws || lower(b.name ?? "") === lower(req.name))) ?? [];
    const ok = mine.length === 1 && mine[0]!.ws === made.ws;
    steps.push(step("mapping", ok, ok ? "在项目映射里" : mine.length ? "项目映射里有指向别的工作区的同名绑定, 重跑开通会换掉" : "不在项目映射里"));
  }
  const item = list.workspaces.find((w) => w.key === made.key || w.candidates.some((c) => c.conn === made.conn && c.ws === made.ws));
  steps.push(step("login", !!item?.login, item?.login ? item.login : !list.granted ? "这把令牌接入时没勾同时接入工作区, 只列不给登录; 重跑一次开通 (不带 --check) 会补上" : item ? `列表里有它但没给登录${item.note ? ` (${item.note})` : ""}` : "列表里还没有它"));
  return { host: made.host, path: made.path, key: made.key, steps };
}

async function provisionOnce(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; req: CtxProvisionReq; base: string }): Promise<Omit<CtxProvisioned, "name">> {
  const { grant: g, req } = x;
  // 先只按 6 秒读各台 (挑 near 用), 目标机的真状态由 makeWorkspace 单独等; 不让离线的那台拖慢整次开通
  const before = await listFor(core, hub, { grant: g, token: x.token });
  const already = before.workspaces.find((w) => lower(w.name) === lower(req.name));
  const near = already ?? nearOf(before.workspaces, req.near);
  const made = await makeWorkspace(hub, g, req, near, before.workspaces);
  if (!made) return { steps: [step("workspace", false, `还没开通: ${near.pick.host} 上没有 ${req.name}`)] };
  const steps: CtxProvisionStep[] = [step("workspace", true, `${made.existed ? "已有" : made.reused ? "接着上次留下的目录建好" : "已建"} ${made.host}:${made.path}${made.note ? `; ${made.note}` : ""}`)];
  grantTo(hub, g, made, req.name);
  // 带 provision 开通给自己用的就是要用它: 接入时没勾"同时接入工作区"也补上, 不然登录这一项永远 ✗ (#1212 线上 check 第五项)
  const cur = core.ctx.store.grant(g.id);
  if (cur && !cur.workspace) core.ctx.store.update({ ...cur, workspace: true });
  const granted = !!already || hub.grantWs.rows(g.id).some((r) => r.conn === made.conn && r.ws === made.ws);
  steps.push(step("grant", granted, granted ? "你能用它 (直授的接入人随时可在 \"这个 Agent 能用的工作区\" 取消)" : "没授给你"));
  if (req.project) {
    const scope = projectScope(core, g, req.project);
    const bind: WsBind = { conn: made.conn, ws: made.ws, name: req.name, path: made.path, host: made.host, key: made.key, ...(req.repo ? { remote: repoUrl(req.repo) } : {}) };
    steps.push(step("mapping", true, await joinMapping(core, hub, g.uid, scope, bind, x.base, made.live, made.oldKey)));
  }
  // 前几项已写下, 最后读列表失败不该整体报错 (报错会让人以为没开成又重跑): 如实标登录这一项
  // 目标机这次读得到状态就等它 (新工作区要在状态里才算在线); 只靠心跳的不再等, 新工作区已记进心跳快照
  const after = await listFor(core, hub, { grant: { ...g, workspace: true }, token: x.token, ...(made.beat ? {} : { waitConn: made.conn }) }).catch((e: unknown) => ({ workspaces: [] as AgentWsItem[], granted: true, why: e instanceof Error ? e.message : String(e) }));
  const item = after.workspaces.find((w) => w.key === made.key || w.candidates.some((c) => c.conn === made.conn && c.ws === made.ws));
  steps.push(step("login", !!item?.login, item?.login ? item.login : "why" in after ? `读列表失败 (${after.why}), 稍后 hxaioa workspaces 再看` : after.granted ? "列表里还没有它, 稍后 hxaioa workspaces 再看" : "这把令牌接入时没选同时接入工作区, 只列不给登录; 请接入人重接时勾上"));
  return { host: made.host, path: made.path, key: made.key, steps };
}

export const PROVISION_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.workspace.provision": async (hub, jp, next, ctx) => {
    const out = await next();
    const mine = await provisionOn(ctx.core(), hub, jp.input);
    return { ...out, ...mine, steps: [...out.steps, ...mine.steps] };
  },
};
