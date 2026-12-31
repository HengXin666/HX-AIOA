import type { SqlMeter } from "./sql-meter";
import type { AvatarStore } from "./avatar/store";
import type { Migrator } from "./files/migrate";
import type { UpgradeGuard } from "./upgrade/guard";
import type { TranslateStore } from "./translate/store";
import type { FileStore } from "./files/store";
import type { Market } from "./plugins/market";
import type { PluginStore } from "./plugins/store";
import type { PluginKernel } from "./plugins/kernel";
import type { TrustStore } from "./plugins/trust-store";
import type { ShareStore } from "./plugins/share-store";
import type { ServerPlugins } from "./plugins/registry";
import type { PluginHost } from "./plugins/sdk/host";
import type { PDataStore } from "./plugins/pdata";
import type { PluginSettings } from "./plugins/settings";
import type { KeyInfo, Scope, UserPublic } from "@hx-aioa/protocol";
import type { AgentService } from "./agents";
import type { E2eRooms } from "./ctx/e2e-room";
import type { AgentGui } from "./agent-gui";
import type { ChatStore } from "./chat-store";
import type { Config } from "./config";
import type { PromptStore } from "./prompts/store";
import type { Env } from "./env";
import type { MetricRouter } from "./metrics";
import type { Pipeline } from "./pipeline";
import type { Presence } from "./presence";
import type { Registry } from "./registry";
import type { Sockets } from "./sockets";
import type { Spaces } from "./spaces";
import type { Terminals } from "./terminal";
import type { ProjectFeed } from "./projects/feed";
import type { ProjectStore } from "./projects/store";
import type { RoomStore } from "./rooms";
import type { CtxService } from "./ctx/service";
import type { FlowStore } from "./workflow/flow-store";
import type { EvStore } from "./store-ev";
import type { WebPush } from "./webpush/service";
import { compilePath } from "./route-table";

// AUTH_TOKEN 视为母号的全权限凭证; 接入 key 只写不读, 按 scope 授权
// 账号登录的设备在自己的 DO 里同样视为 owner, user / session 用于审计与踢下线
// 子号 (member) 只能进自己所在的多人群: 给它一把没有任何 scope 的虚拟 key, 其余接口自然 403
export type Member = { user: UserPublic; session: string };
export type Principal = { owner: true; user?: UserPublic; session?: string } | { owner: false; key: KeyInfo; member?: Member };

export type Core = {
  env: Env;
  store: EvStore;
  registry: Registry;
  config: Config;
  // 主账号覆盖过的提示词 (#313), 读生效正文都经它
  prompts: PromptStore;
  pipeline: Pipeline;
  agents: AgentService;
  metrics: MetricRouter;
  sockets: Sockets;
  spaces: Spaces;
  chats: ChatStore;
  // 谁在监听 / 输入, 只在内存
  presence: Presence;
  rooms: RoomStore;
  projects: ProjectStore;
  // projects 帧与星标 (#259)
  projectFeed: ProjectFeed;
  // 外接令牌 (#266)
  ctx: CtxService;
  // 自助线上测试群 (#1195); 单测里的假 Core 可以不给
  e2e?: E2eRooms;
  // 用户工作流与运行 (#819); 单测里的假 Core 可以不给
  flows?: FlowStore;
  // 浏览器订阅与 Web Push 发送 (W3)
  webpush: WebPush;
  files: FileStore;
  migrator: Migrator;
  upgrade: UpgradeGuard; // 部署书签与数据版本闸门 (#2460)
  plugins: PluginStore;
  // 插件内核 (白名单, 账号启用, 扩展点, 事件) 与插件通用数据
  kernel: PluginKernel;
  pdata: PDataStore;
  // 插件设置 (settings 扩展点): 账号覆盖清单默认值
  psettings: PluginSettings;
  // 始终信任 (#202): 新版自动放行的开关与审计
  trust: TrustStore;
  // 共享与邀请 (#204): 按资源的授权与审计
  shares: ShareStore;
  // 译文缓存与每月计费字符
  tr: TranslateStore;
  // 服务端插件 (L2a) 宿主 (#176): 路由, 定时, webhook, 服务, 事件都经它装配, 内核不点名具体插件
  l2a: PluginHost<ServerPlugins>;
  market: Market;
  users: Users;
  terms: Terminals;
  // Agent GUI (#126): 会话索引, 待审批卡片, 配对转发
  agentGui: AgentGui;
  // 账号密码复核 (终端票据用), 只有主 Hub 有账号目录
  checkPassword: (userId: string, password: string) => Promise<boolean>;
  // 本 DO 数据库当前大小 (字节)
  dbSize: () => number;
  // SQL 计量 (#169), 单元测试里的假 Core 可以不给
  meter?: SqlMeter;
  // 头像统一 (#2123): 谁的头像指向哪里与用户包; 单测里的假 Core 可以不给 (不下发 shown)
  avatars?: AvatarStore;
};

// seen: 账号设备会话最近的活动时间 (#130), 没有账号目录时不给
// list: 本部署全部账号 (共享面板选成员用, #204), 没有账号目录时不给
export type Users = { get: (id: string) => UserPublic | null; find: (ref: string) => UserPublic | null; ownerId: () => string; seen?: (id: string) => number; list?: () => UserPublic[] };

export type ReqCtx = { req: Request; url: URL; params: string[]; who: Principal; core: Core };
// ROOM: 主人, 子号, key 都放行, 由处理函数按群身份再判
export type Need = "owner" | "room" | Scope;
export type Handler = (c: ReqCtx) => Promise<Response> | Response;
// plugin (#1191): 插件注册的路由带上插件 id, 计量按插件分
export type Route = { method: string; path: string; re: RegExp; need: Need; handler: Handler; plugin?: string };
export const OWNER: Need = "owner";
export const ROOM: Need = "room";

export function route(method: string, path: string, need: Need, handler: Handler): Route {
  return { method, path, re: compilePath(path), need, handler };
}

export function allowed(who: Principal, need: Need): boolean {
  if (who.owner || need === ROOM) return true;
  return need !== OWNER && who.key.scopes.includes(need as Scope);
}

export const keyIdOf = (who: Principal) => (who.owner ? null : who.key.id);
