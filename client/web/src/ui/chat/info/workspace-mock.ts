import { MANUAL_PASTE_LINE, PATH_CHATS, PATH_CTX_GRANTS, PATH_HXOA, type ChatMeta, type ChatWorkspace, type HxoaConn, type HxoaState, type MappedAgent, type Mapping, type MappingLevel, type MappingRead, type MappingScope, type UserPublic, type WsBind, withBinds } from "@hx-aioa/protocol";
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

export const WS_SCENES = ["root", "inherited", "override", "offline", "pending", "resetask", "reset", "revokeask", "revoke", "member", "gone", "edit", "overedit", "drop", "project", "projectedit", "projectempty", "domainmenu", "domain"] as const;
export type WsScene = (typeof WS_SCENES)[number];

const ckpt = (phase: string, decision: string, ago: number) => ({ phase, decision, at: new Date(now - ago * MIN).toISOString() });
const AGENTS: MappedAgent[] = [
  { tok: "c3d4", grant: "ctx_hark", product: "hark", name: "Hark", state: "working", planStep: 2, planTotal: 5, ckpt: ckpt("impl", "群信息工作区段接上状态接口", 3), branch: "hxoa/hark-c3d4", last: now - MIN, online: true, session: "ready", gen: 1 },
  { tok: "e5e6", grant: "ctx_codex", name: "Codex", state: "waiting", planStep: 4, planTotal: 4, ckpt: ckpt("verify", "单测与截图都过了, 等评审", 12), branch: "hxoa/codex-e5e6", last: now - 12 * MIN, online: true, session: "stale", gen: 2 },
  { tok: "b9b0", name: "hx-本机", state: "idle", branch: "hxoa/hx-b9b0", last: now - 95 * MIN, online: false },
];
const PENDING_AGENTS: MappedAgent[] = AGENTS.map((a) => (a.grant ? { ...a, state: "idle", planStep: undefined, planTotal: undefined, ckpt: undefined, session: "pending", gen: undefined } : a));
// 同服务端提示词 agent-init (server/src/prompts/agent-init.md) 按 Hark 填好的样子, 只换了地址
const INIT_TEXT = [
  "你是 HX-AIOA (服务地址 https://aioa.example.com) 里的云 Agent \"Hark\"。以后我要你做的事都发在这个对话里, 不另开对话; 我说 \"重置会话\" 时会新开一个对话, 再发一次这段。",
  "- 你接了什么: 聊天上下文 (hxaioa ctx, 范围 项目 开发组), 代码工作区 (hxoa, https://hxoa.example)。登录已按网页指引做过, 令牌不过期, 只由我吊销; 命令报未登录或 401 时直接告诉我, 不要自己找别的令牌。",
  "- 工具: `hxaioa ctx rooms` / `read <群>` / `thread` / `search` 读上下文。",
  "- 代码: `hxoa status` 看你的工作树与分支, `hxoa cat` / `grep` / `replace` / `exec` 读写与跑命令 (用法见 `hxoa guide`)。只在自己的分支上提交, 不碰主线, 合并由我决定。",
  "- 回报: 接到活先 `hxoa ckpt plan \"步骤一; 步骤二\"`, 每做完一步 `hxoa ckpt <阶段> \"<做了什么>\" --step N`, 群里就看得到你做到哪; 改代码走 issue 与 PR (正文写 Refs #N); 卡住或要我定的, 在这里直接问。",
  "- 一件活干完不要运行 `hxaioa ctx done` (会连工作区令牌一起吊销); 下一件活还在这个对话里。",
].join("\n");

// hxoad 停了 (offline 场景由截图入口在页面画好后调, revoke 场景吊销时停): 之后读到离线, 吊销记作待收回
let down = false;
export const dropHxoad = () => void (down = true);

// 吊销过的不再列 (同服务端)
const revoked = new Set<string>();
const scopeKey = (s: MappingScope) => (s.kind === "room" ? `r:${s.channel}` : s.id);
// 项目层绑了两个工作区 (#700): 台式机上的主仓与笔记本上的组件库; 群覆盖只绑一个
const BINDS: WsBind[] = [
  { conn: CONN, ws: WS_ID, note: "主仓", name: "HX-AIOA", path: "/home/hx/HX-AIOA", host: "家里的台式机" },
  { conn: "c_lap", ws: "c5c6", note: "组件库", name: "HX-UI", path: "/home/hx/HX-UI", host: "笔记本" },
];
const mapping = (scope: MappingScope, owner = MOCK_ME): Mapping => withBinds({ id: `map_${scopeKey(scope)}`, scope, owner, created: MOCK_NOW }, scope.kind === "room" ? BINDS.slice(0, 1) : BINDS);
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

const OVERRIDE: readonly WsScene[] = ["override", "overedit", "drop"];
function levelOf(scene: WsScene): MappingLevel {
  return OVERRIDE.includes(scene) ? "room" : "project";
}

function workspaceOf(scene: WsScene): ChatWorkspace {
  const level = levelOf(scene);
  const owner = scene === "member" || scene === "gone" ? "u_zy" : MOCK_ME;
  const m = mapping(level === "room" ? ROOM : PROJECT, owner);
  const online = !down;
  // 两个绑定时 Codex 在笔记本的 HX-UI 上, 其余在主仓 (#700 按工作区分组)
  const at = (a: MappedAgent) => m.binds[a.tok === "e5e6" && m.binds.length > 1 ? 1 : 0]!;
  const agents = (!online ? [] : scene === "pending" ? PENDING_AGENTS : AGENTS).filter((a) => !revoked.has(a.tok)).map((a) => ({ ...a, conn: at(a).conn, ws: at(a).ws }));
  // inherited 场景的第二个绑定 (笔记本) 离线: 头部要写 "1 个离线", 不被另一个在线盖住 (#700 盲审)
  const binds = m.binds.map((b, i) => ({ conn: b.conn, ws: b.ws, ...(b.name ? { name: b.name } : {}), ...(b.host ? { host: b.host } : {}), ...(b.note ? { note: b.note } : {}), online: online && !(scene === "inherited" && i > 0) }));
  return { mapping: m, level, status: { online, checkedAt: now - 4000, ...(online ? { wsName: "HX-AIOA" } : {}), binds, agents }, ...(scene === "gone" ? { ownerGone: true } : {}) };
}

function mappingReadOf(scene: WsScene, key: string): MappingRead {
  const ws = workspaceOf(scene);
  const hit = ws.mapping ? { mapping: ws.mapping, level: ws.level } : null;
  if (key === `r:${WS_CH}`) return { mapping: OVERRIDE.includes(scene) ? hit!.mapping : null, effective: hit };
  if (key === "j:dev" && scene === "projectempty") return { mapping: null, effective: null };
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
    if (agent && method === "DELETE") {
      if (scene === "revoke") down = true;
      return (revoked.add(agent[1]!), { ok: true, pending: down });
    }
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
