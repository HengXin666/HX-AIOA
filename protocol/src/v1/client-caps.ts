import type { ItemType } from "./constants";
import type { ExtPoint } from "./plugin-v2";

// 客户端能力表 (#156): 每个端从哪个构建号起支持哪些工作台组件, 扩展点, 权限; 市场 CI 与服务端拉源用同一张表校验插件。
// 构建号: 安卓 = versionCode = android.yml 的 GITHUB_RUN_NUMBER = Release 标签 android-N 的 N; Web = deploy.yml 的 GITHUB_RUN_NUMBER (version.json 的 web)。
// 维护: 客户端新增或接上一种组件, 扩展点, 权限时, 同一 PR 在这里登记 "从哪个构建号起" (合并后那次 Release / 部署的号),
// 安卓附画廊截图, Web 附截图测试; 只登记真实可用的, 没接的不写。known 是已发布的最大构建号, CI 离线时用它判断 "不能写未来版本"。
export const CLIENT_KINDS = ["android", "web"] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];
// 只依赖服务端与 Agent, 没有界面贡献的插件写 ["*"]
export const CLIENT_ANY = "*";
export type ClientDecl = ClientKind | typeof CLIENT_ANY;
// 没写 clients 的存量插件都是按安卓做的
export const DEFAULT_CLIENTS: readonly ClientDecl[] = ["android"];
// 各端的显示名: 市场的平台分面直接遍历 CLIENT_KINDS, 新端加在这里就多一个筛选项
export const CLIENT_LABELS: Record<ClientKind, string> = { android: "安卓", web: "Web" };
export const CLIENT_ANY_LABEL = "全部端 (无界面)";
export const isClientKind = (v: unknown): v is ClientKind => (CLIENT_KINDS as readonly unknown[]).includes(v);

// 握手: /api/v1/stream, /api/v1/compat, 插件列表与贡献接口上带 client=android|web&cb=<构建号>
export const QUERY_CLIENT = "client";
export const QUERY_CLIENT_BUILD = "cb";
export type ClientRef = { kind: ClientKind; build?: number };
const MAX_BUILD = 1e9;
export const isBuild = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) < MAX_BUILD;

/** 读查询参数里的端与构建号; 端不认识就当没给, 构建号不对只丢构建号。 */
export function parseClient(kind: string | null, cb: string | null): ClientRef | undefined {
  if (!isClientKind(kind)) return undefined;
  const n = cb && /^\d{1,9}$/.test(cb) ? Number(cb) : Number.NaN;
  return isBuild(n) ? { kind, build: n } : { kind };
}

// 只有客户端渲染的扩展点与权限要看端; 其余 (数据集合, 推送管线, 消息管线) 在服务端执行, 与端无关
// themes (hxTheme 1): 端接上后在 points 登记构建号, 没登记的端上声明了主题的插件按 "缺能力" 显示 (Web 自 web-1254 起, 安卓自 android-1689 起)
// frontends (#2624, 插件自带前端): Web 自 web-1312 起是整页插槽里的沙箱 iframe (要权限 ui.webview), 安卓还没做 (WebViewAssetLoader + WebMessagePort 跟进)
export const CLIENT_POINTS: readonly ExtPoint[] = ["commands", "widgets", "settings", "core.theme.base", "core.chat.renderer", "themes", "frontends"];
export const CLIENT_PERMS: readonly string[] = ["ui.webview"];

export type ClientCaps = {
  // 已发布的最大构建号
  known: number;
  // 能渲染插件工作台 (space) 的最低构建号; 没有就是还不支持
  space?: number;
  items: Partial<Record<ItemType, number>>;
  points: Partial<Record<ExtPoint, number>>;
  perms: Record<string, number>;
  // 客户端手写了这个插件的界面 (不走通用渲染): 它在 CLIENT_POINTS 上的贡献从该构建号起算支持
  native: Record<string, number>;
  // 插槽 (#214, ui-slots.ts): 从哪个构建号起能画这个插槽里的挂载
  slots: Record<string, number>;
};

// 手写插件界面冻结 (#214): 只允许这几项存量, 新插件的界面一律走 views + 插槽; tools/check-kit.ts 查
// hxoa 管理已迁到 views + app.page (#216), 两端的手写分组退役; 安卓 GitHub 接入的手写页按主人要求恢复原版 (#1776, #24355), 冻结表只减不增
export const NATIVE_FROZEN: Record<ClientKind, readonly string[]> = { android: ["hengxin666.github"], web: [] };

const SPACE_SINCE = 17;
const WEB_EXT_SINCE = 185;
const WEB_THEMES_SINCE = 1254;
// 插件自带前端 (#2624): 写本 PR 时 main 最新的 deploy.yml 运行号是 1311, 取下一个; 合入前按 main 上真实的下一个运行号改
const WEB_FRAME_SINCE = 1312;
const ANDROID_EXT_SINCE = 167;
const ANDROID_THEMES_SINCE = 1689;
export const CLIENT_CAPS: Record<ClientKind, ClientCaps> = {
  // 安卓: 工作台全部组件 android-17 (#16), todo 组件已退役由待办插件的精简列表接管 (#1311), 主题插件 android-125 (令牌与 kit/Tokens.kt 的 AioaColors 同名);
  // GitHub 接入的卡片与同步命令是手写页面, 跟插件启用走从 android-121 起 (#1361 迁过插槽, #1776 按主人要求恢复原版); ui.webview 插槽还没做
  android: {
    known: ANDROID_THEMES_SINCE,
    space: SPACE_SINCE,
    items: {
      value: SPACE_SINCE,
      sparkline: SPACE_SINCE,
      line: SPACE_SINCE,
      ring: SPACE_SINCE,
      status_grid: SPACE_SINCE,
      task_card: SPACE_SINCE,
      list: SPACE_SINCE,
      report: SPACE_SINCE,
      button: SPACE_SINCE,
      chat: SPACE_SINCE,
      approval: SPACE_SINCE,
      // 云 Agent 网关整页 (#187), 手写界面
      cloud_agent: 171,
      // 插件界面 (#209): 服务端给的声明式界面, 通用渲染
      plugin_view: 186,
    },
    // #176: 命令 (插件详情与搜索), 设置 (插件详情), 聊天呈现自 android-167 起
    // 主题插件 themes (seed 合成, 方案 v5 A1) 自 android-1689 起 (A1 #2513 合入后的 android.yml 运行号)
    points: { "core.theme.base": 125, commands: ANDROID_EXT_SINCE, settings: ANDROID_EXT_SINCE, "core.chat.renderer": ANDROID_EXT_SINCE, themes: ANDROID_THEMES_SINCE },
    // 实时通知 (#223, data.live 原地更新常驻通知, 通知按钮) 自 android-213 起, 通知撤回 / 本机提醒 / 通知里输入 / 桌面快捷方式自 android-216 起; 都由服务端填写, 不是清单权限, 不进 perms
    perms: {},
    // hxoa 管理的手写页 (android-145 起, #142) 已退役, 改走 views + app.page (#216); GitHub 接入的手写页 (android-121 起) 恢复原版 (#1776)
    native: { "hengxin666.github": 121 },
    // 插槽发布后在这里登记构建号, 没发布前不写
    // #214: 插件页面, 总览卡片, 插件详情状态段自 android-201 起 (主机详情页还没有, 不登记); 仓库详情 repo.detail 自 android-1116 起 (#1291), 资源页详情 res.detail 自 android-1138 起 (#1196 足迹);
    // 资源子项 res.nav, 插件空间整页 space.page, 页头动作 space.action 自 android-1150 起 (#1359, 本 PR 合入后的构建); 群消息下方 chat.message 自 android-1170 起 (#1311, 写本 PR 时已发布到 android-1169, 取下一个运行号; 之间别的运行没有它也无妨: 旧端不取这个插槽)
    slots: { "space.panel": 186, "app.page": 201, "overview.card": 201, "plugin.detail": 201, "repo.detail": 1116, "res.detail": 1138, "res.nav": 1150, "space.page": 1150, "space.action": 1150, "chat.message": 1170 },
  },
  // Web (React 版): 插件工作台页 web-163 (#167), todo 组件已退役由待办插件的精简列表接管 (#1311);
  // 其余组件接上后在这里登记, ui.webview 在 Web 上是整页插槽里只给脚本的沙箱 iframe (插件自带前端 contributes.frontends, #2624, 自 web-1312 起)
  // #176: 命令 (命令面板), 设置 (插件详情), 主题, 聊天呈现自 web-185 起; 主题插件 themes (seed 合成, 方案 v5 W1) 自 web-1254 起 (W1 #2459 合入后的部署运行号); 带 panel 的 widgets 落成插件空间, 按工作台与组件类型算
  // 插槽 (#214) 自 web-258 起, 主机详情 host.detail 自 web-336 起 (#416), 资源页详情 res.detail 自 web-682 起 (#1196 足迹, 同下), 仓库详情 repo.detail 自 web-662 起 (#1291, 本 PR 合入后的部署构建; github 清单 engines.web 跟着升到 662, Web 与服务端同一次部署, 旧标签页刷新即新版); 资源子项 res.nav, 插件空间整页 space.page, 页头动作 space.action 自 web-700 起 (#1359, 本 PR 合入后的部署构建); 群消息下方 chat.message 自 web-722 起 (#1311, 写本 PR 时 main 部署到 web-721, 取下一个运行号); 云 Agent 网关整页 (cloud_agent) 自 web-198 起 (#187); 列表 list 随插件工作台页 web-163 一起画 (#167 的 items.tsx), 当时漏登记, #2284 邮件空间的面板要它时补上; 插件界面 plugin_view 自 android-186 / web-240 起 (#209); hxoa 管理的手写分组 (web-115 起, #155) 已退役, 改走 views + app.page (#216)
  web: { known: WEB_FRAME_SINCE, space: 163, items: { cloud_agent: 198, plugin_view: 240, list: 163 }, points: { commands: WEB_EXT_SINCE, settings: WEB_EXT_SINCE, "core.theme.base": WEB_EXT_SINCE, "core.chat.renderer": WEB_EXT_SINCE, themes: WEB_THEMES_SINCE, frontends: WEB_FRAME_SINCE }, perms: { "ui.webview": WEB_FRAME_SINCE }, native: {}, slots: { "space.panel": 240, "app.page": 258, "overview.card": 258, "plugin.detail": 258, "host.detail": 336, "repo.detail": 662, "res.detail": 682, "res.nav": 700, "space.page": 700, "space.action": 700, "chat.message": 722 } },
};
