import { MANUAL_PASTE_LINE, PATH_CHATS, PATH_CTX_GRANTS, PATH_HXOA, type ChatMeta, type ChatWorkspace, type HxoaConn, type HxoaState, type MappedAgent, type Mapping, type MappingLevel, type MappingRead, type MappingScope, type UserPublic } from "@hx-aioa/protocol";
import { MOCK_BOTS, MOCK_CHATS, MOCK_ME, MOCK_NOW, MOCK_USERS } from "../../../core/projects-mock";
import { adminRoute } from "../../project/admin-mock";
import type { MockRoute } from "../../dev/harness";

// ?mock=workspace 的假服务端 (只被 workspace.harness.tsx 引, 生产包里没有): 群 1101 (开发组 / 前端) 的工作区映射, 照 #612 的例子: Hark, Codex 经映射接入, 主人本机直连一个
export const WS_CH = "1101";
const MIN = 60_000;
const now = Date.now();
const CONN = "c_home";
const WS_ID = "a1b2";
const OTHER = "u_lw";

export type WsScene = "root" | "inherited" | "override" | "offline" | "pending" | "reset" | "revoke" | "member" | "gone" | "edit" | "project" | "domain";
export const WS_SCENES: readonly WsScene[] = ["root", "inherited", "override", "offline", "pending", "reset", "revoke", "member", "gone", "edit", "project", "domain"];

const ckpt = (phase: string, decision: string, ago: number) => ({ phase, decision, at: new Date(now - ago * MIN).toISOString() });
const AGENTS: MappedAgent[] = [
  { tok: "c3d4", grant: "ctx_hark", name: "Hark", state: "working", planStep: 2, planTotal: 5, ckpt: ckpt("impl", "群信息工作区段接上状态接口", 3), branch: "hxoa/hark-c3d4", last: now - MIN, online: true, session: "ready", gen: 1 },
  { tok: "e5e6", grant: "ctx_codex", name: "Codex", state: "waiting", planStep: 4, planTotal: 4, ckpt: ckpt("verify", "单测与截图都过了, 等评审", 12), branch: "hxoa/codex-e5e6", last: now - 12 * MIN, online: true, session: "stale", gen: 2 },
  { tok: "b9b0", name: "hx-本机", state: "idle", branch: "hxoa/hx-b9b0", last: now - 95 * MIN, online: false },
];
const PENDING_AGENTS: MappedAgent[] = AGENTS.map((a) => (a.grant ? { ...a, state: "idle", planStep: undefined, planTotal: undefined, ckpt: undefined, session: "pending", gen: undefined } : a));
const INIT_TEXT = "你已接入 AIOA 群 \"Web 端\" 与 hxoa 工作区 HX-AIOA。\n1. 读群上下文: hxaioa ctx read\n2. 代码在 hxoa 工作区里, worker 分支 hxoa/hark-c3d4, 每步 hxoa ckpt --step\n3. 进度走 issue / PR, 卡住在群里说一声";

// 吊销过的不再列 (同服务端)
const revoked = new Set<string>();
const scopeKey = (s: MappingScope) => (s.kind === "room" ? `r:${s.channel}` : s.id);
const mapping = (scope: MappingScope, owner = MOCK_ME): Mapping => ({ id: `map_${scopeKey(scope)}`, scope, conn: CONN, ws: WS_ID, owner, created: MOCK_NOW });
const PROJECT: MappingScope = { kind: "project", id: "j:dev" };
const ROOM: MappingScope = { kind: "room", channel: WS_CH };

const CONNS: HxoaConn[] = [
  { id: CONN, name: "家里的台式机", base: "https://hxoa.example", at: MOCK_NOW, kind: "admin", hello: { server: "hxoad/2.14.5", admin: "aioa", publicUrl: "https://hxoa.example" } },
  { id: "c_lap", name: "笔记本", base: "https://lap.example", at: MOCK_NOW, kind: "admin", hello: { server: "hxoad/2.14.5", admin: "aioa", publicUrl: "https://lap.example" } },
];
const wsOf = (id: string, name: string, workers: boolean) => ({ id, name, path: `/home/hx/${name}`, workers, exec: true, git: true, online: 0, tokens: [] });
const STATE: HxoaState = { server: "hxoad/2.14.5", publicUrl: "https://hxoa.example", workspaces: [wsOf(WS_ID, "HX-AIOA", true), wsOf("c5c6", "HX-UI", true), wsOf("d7d8", "notes", false)] };

/** 这个场景里 "我" 是谁, 在群里什么身份。 */
export function sceneUser(scene: WsScene): { user: UserPublic; role: ChatMeta["role"] } {
  if (scene === "member") return { user: MOCK_USERS.find((u) => u.id === "u_xm")!, role: "member" };
  if (scene === "gone") return { user: MOCK_USERS.find((u) => u.id === OTHER)!, role: "admin" };
  return { user: MOCK_USERS[0]!, role: "owner" };
}

function levelOf(scene: WsScene): MappingLevel {
  return scene === "override" ? "room" : "project";
}

function workspaceOf(scene: WsScene): ChatWorkspace {
  const level = levelOf(scene);
  const owner = scene === "member" || scene === "gone" ? "u_zy" : MOCK_ME;
  const m = mapping(level === "room" ? ROOM : PROJECT, owner);
  const online = scene !== "offline";
  const agents = (!online ? [] : scene === "pending" ? PENDING_AGENTS : AGENTS).filter((a) => !revoked.has(a.tok));
  return { mapping: m, level, status: { online, checkedAt: now - 4000, ...(online ? { wsName: "HX-AIOA" } : {}), agents }, ...(scene === "gone" ? { ownerGone: true } : {}) };
}

function mappingReadOf(scene: WsScene, key: string): MappingRead {
  const ws = workspaceOf(scene);
  const hit = ws.mapping ? { mapping: ws.mapping, level: ws.level } : null;
  if (key === `r:${WS_CH}`) return { mapping: scene === "override" ? hit!.mapping : null, effective: hit };
  if (key === "j:dev" || key === "j:product") return { mapping: key === "j:dev" ? mapping(PROJECT) : mapping({ kind: "project", id: "j:product" }), effective: null };
  return { mapping: null, effective: { mapping: mapping({ kind: "project", id: "j:product" }), level: "project" } };
}

/** 假接口: 群 1101 的工作区, 映射, 我的 hxoa 接入与令牌; 其余交给 ?mock=admin 的假服务端 (项目, 成员, 头像)。 */
export const workspaceRoute =
  (scene: WsScene): MockRoute =>
  (path, init, url) => {
    const method = init?.method ?? "GET";
    const me = sceneUser(scene);
    if (path === PATH_CHATS) return { chats: MOCK_CHATS.map((c) => (c.channel === WS_CH ? { ...c, role: me.role, members: 6 } : c)) };
    if (path.endsWith(`/chats/${WS_CH}/workspace`)) return workspaceOf(scene);
    const agent = /\/workspace\/agents\/([^/]+)(\/reset)?$/.exec(path);
    if (agent?.[2]) {
      const manual = agent[1] === "c3d4";
      return { session: { grant: "ctx_x", gen: 2, initVersion: 0, resetAt: now, via: manual ? "manual" : "gateway", ...(manual ? {} : { gateway: "g1", agentId: "a1" }) }, ...(manual ? { manual: { line: MANUAL_PASTE_LINE.reset, text: INIT_TEXT } } : {}) };
    }
    if (agent && method === "DELETE") return (revoked.add(agent[1]!), { ok: true, pending: scene === "revoke" });
    const mp = /\/mappings\/([^/]+)$/.exec(path);
    if (mp) return method === "PUT" ? { mapping: mapping(ROOM) } : method === "DELETE" ? { ok: true } : mappingReadOf(scene, decodeURIComponent(mp[1]!));
    if (path === PATH_HXOA) return { conns: CONNS };
    if (path.startsWith(`${PATH_HXOA}/`) && path.endsWith("/state")) return STATE;
    if (path === PATH_CTX_GRANTS) return { grants: scene === "member" || scene === "gone" ? [] : [{ id: "ctx_hark" }, { id: "ctx_codex" }] };
    if (path.endsWith(`/chats/${WS_CH}/ctx`)) return { bots: MOCK_BOTS };
    if (path.includes("/messages")) return { messages: [], head: 0 };
    if (path.endsWith("/presence")) return { online: [MOCK_ME, "u_xm"], seen: {} };
    if (path.endsWith(`/chats/${WS_CH}/members`)) return { members: MOCK_USERS.slice(0, 6).map((u, i) => ({ id: u.id, name: u.name, display: u.display, role: i ? "member" : "owner", joined: MOCK_NOW })) };
    return adminRoute(path, init, url);
  };
