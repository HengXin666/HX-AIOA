import {
  HXOA_KIND_ADMIN,
  MAPPING_BINDS_MAX,
  hxoaInitRepo,
  hxoaParentDir,
  hxoaRemoteKey,
  hxoaWsKey,
  withBinds,
  type AgentWsItem,
  type CtxGrant,
  type CtxProvisionReq,
  type CtxProvisionStep,
  type CtxProvisioned,
  type HxoaGrantWs,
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
import { listFor } from "./logical";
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

/** 把新工作区并进项目映射: 已有映射追加绑定 (同一主人才行), 没有就建; 同 PUT /mapping 的推送登记与继承仓库重算。 */
async function joinMapping(core: Core, hub: HxoaHub, owner: string, scope: MappingScope, bind: WsBind, base: string): Promise<string> {
  const old = hub.mappings.get(scope);
  if (old && old.owner !== owner) throw conflict("这个项目的工作区映射是别人建的, 只能由他加");
  if (old?.binds.some((b) => b.key === bind.key || (b.conn === bind.conn && b.ws === bind.ws))) return "已在项目映射里";
  if ((old?.binds.length ?? 0) >= MAPPING_BINDS_MAX) throw conflict(`项目映射最多 ${MAPPING_BINDS_MAX} 个工作区`);
  const mapping: Mapping = withBinds({ id: randomId(MAPPING_ID_PREFIX), scope, owner, created: Date.now() }, [...(old?.binds ?? []), bind]);
  if (old) hub.status.drop(old);
  hub.mappings.put(mapping);
  await ensurePush(hub, owner, bind.conn, base, mapping.created, true);
  if (old) await dropPush(hub, old);
  await refreshScope(core, scope);
  return old ? `已加进项目映射 (共 ${mapping.binds.length} 个工作区)` : "已建项目映射";
}

type Made = { conn: string; ws: string; host: string; path: string; key: string; existed: boolean };

/** 建目录并登记工作区; 同名工作区已直授给自己就当已开通 (可重跑), 别人的同名目录或工作区一律不收编。 */
async function makeWorkspace(hub: HxoaHub, g: CtxGrant, req: CtxProvisionReq, near: AgentWsItem, usable: AgentWsItem[]): Promise<Made | null> {
  const svc = hub.of(g.uid);
  const conn = near.pick.conn;
  if (!svc.conns().some((r) => r.id === conn && r.kind === HXOA_KIND_ADMIN)) throw bad(`「${near.name}」所在的机器不是接入人自己的, 只能建在他的机器上`);
  if (!near.pick.online) throw conflict(`「${near.name}」所在的 ${near.pick.host} 现在离线, 等它上线再开${near.note ? ` (${near.note})` : ""}`);
  const host = near.pick.host;
  const state = await svc.state(conn);
  const key = req.repo ? (hxoaRemoteKey(repoUrl(req.repo)) ?? "") : "";
  const same = state.workspaces.find((w) => lower(w.name) === lower(req.name));
  if (same) {
    const mine = hub.grantWs.rows(g.id).some((r) => r.conn === conn && r.ws === same.id) || usable.some((w) => w.candidates.some((c) => c.conn === conn && c.ws === same.id));
    if (!mine) throw conflict(`${host} 上已有叫 ${req.name} 的工作区, 不收编; 换个名字, 或请接入人勾给你`);
    return { conn, ws: same.id, host, path: same.path, key: key || hxoaWsKey(conn, same), existed: true };
  }
  if (req.check) return null;
  const parent = hxoaParentDir(near.pick.path);
  const remote = req.repo ? `${repoUrl(req.repo)}.git` : "";
  const cmd = hxoaInitRepo(remote || undefined);
  if (!cmd) throw bad(`仓库地址不能交给 git: ${remote}`);
  // workers 要求工作区是 git 仓库 (#1212 线上实测): 先按非 worker 登记, 建库 (有远端先 clone, 否则 init + 空提交), 再开 workers; 失败撤掉登记
  try {
    const { id, path } = await svc.materialize(conn, { parent, dir: req.name, name: req.name, remote, workers: true, cmd });
    return { conn, ws: id, host, path, key: key || hxoaWsKey(conn, { id }), existed: false };
  } catch (e) {
    if (e instanceof ApiFail && e.message.includes(NAME_TAKEN)) throw conflict(`${host} 的 ${parent} 下已有 ${req.name} 目录, 不收编; 换个名字`);
    throw e;
  }
}

/** 直授给这把令牌 (#749 切片 2 的同一张表), 勾选人记颁发人。 */
function grantTo(hub: HxoaHub, g: CtxGrant, m: Made, name: string): boolean {
  const rows = hub.grantWs.rows(g.id);
  if (rows.some((r) => r.conn === m.conn && r.ws === m.ws)) return false;
  const keep: HxoaGrantWs[] = rows.map(({ key, conn, ws, name: n, host, path }) => ({ key, conn, ws, name: n, host, path }));
  hub.grantWs.set(g.id, g.uid, [...keep, { key: m.key, conn: m.conn, ws: m.ws, name, host: m.host, path: m.path }]);
  return true;
}

export async function provisionOn(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; req: CtxProvisionReq; base: string }): Promise<Omit<CtxProvisioned, "name">> {
  const { grant: g, req } = x;
  const before = await listFor(core, hub, { grant: g, token: x.token });
  const already = before.workspaces.find((w) => lower(w.name) === lower(req.name));
  const near = already ?? nearOf(before.workspaces, req.near);
  const made = await makeWorkspace(hub, g, req, near, before.workspaces);
  if (!made) return { steps: [step("workspace", false, `还没开通: ${near.pick.host} 上没有 ${req.name}`)] };
  const steps: CtxProvisionStep[] = [step("workspace", true, `${made.existed ? "已有" : "已建"} ${made.host}:${made.path}`)];
  if (!req.check) grantTo(hub, g, made, req.name);
  const granted = !!already || hub.grantWs.rows(g.id).some((r) => r.conn === made.conn && r.ws === made.ws);
  steps.push(step("grant", granted, granted ? "你能用它 (直授的接入人随时可在 \"这个 Agent 能用的工作区\" 取消)" : "没授给你"));
  if (req.project) {
    const scope = projectScope(core, g, req.project);
    const bind: WsBind = { conn: made.conn, ws: made.ws, name: req.name, path: made.path, host: made.host, key: made.key, ...(req.repo ? { remote: repoUrl(req.repo) } : {}) };
    if (req.check) {
      const m = hub.mappings.get(scope);
      const ok = !!m?.binds.some((b) => b.conn === made.conn && b.ws === made.ws);
      steps.push(step("mapping", ok, ok ? "在项目映射里" : "不在项目映射里"));
    } else steps.push(step("mapping", true, await joinMapping(core, hub, g.uid, scope, bind, x.base)));
  }
  const after = await listFor(core, hub, { grant: g, token: x.token });
  const item = after.workspaces.find((w) => w.key === made.key || w.candidates.some((c) => c.conn === made.conn && c.ws === made.ws));
  steps.push(step("login", !!item?.login, item?.login ? `HXOA_PROFILE=${item.profile} ${item.login}` : after.granted ? "列表里还没有它, 稍后 hxaioa workspaces 再看" : "这把令牌接入时没选同时接入工作区, 只列不给登录; 请接入人重接时勾上"));
  return { host: made.host, path: made.path, key: made.key, steps };
}

export const PROVISION_ASPECTS: GrantAdvices<HxoaHub> = {
  "agent.workspace.provision": async (hub, jp, next, ctx) => {
    const out = await next();
    const mine = await provisionOn(ctx.core(), hub, jp.input);
    return { ...out, ...mine, steps: [...out.steps, ...mine.steps] };
  },
};
