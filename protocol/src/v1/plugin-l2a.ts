import { CODEREVIEW_PLUGIN } from "./codereview";
import { GH_PLUGIN_ID } from "./gh";
import { BGM_PLUGIN } from "./plugin-bgm";
import { GITHUB_PLUGIN } from "./github";
import { CLOUD_AGENT_PLUGIN } from "./plugin-cloud-agent";
import { HXOA_PLUGIN } from "./plugin-hxoa";
import { KIT_PLUGIN } from "./plugin-kit";
import { MAIL_PLUGIN } from "./plugin-mail";
import { METRO_PLUGIN } from "./plugin-metro";
import { DRIVE_PLUGIN, HOSTS_PLUGIN } from "./host-pages";
import { PRIVATE_L2A, PRIVATE_L2A_TENANCY } from "./plugin-l2a-private";
import type { PluginTenancy } from "./plugin-tenancy";
import { TODO_PLUGIN } from "./plugin-todo";

// 这次部署编进去的服务端插件代码 (L2a); 清单写 "server": true 的必须在这里, 反之亦然, 市场 CI 校验
// 私有源的服务端插件 (#207) 构建时挂进来, PRIVATE_L2A 由 tools/private-plugins.ts 生成, 没有私有源时为空
export const BUILTIN_L2A = [TODO_PLUGIN, GITHUB_PLUGIN, GH_PLUGIN_ID, HXOA_PLUGIN, CLOUD_AGENT_PLUGIN, KIT_PLUGIN, METRO_PLUGIN, BGM_PLUGIN, MAIL_PLUGIN, DRIVE_PLUGIN, HOSTS_PLUGIN, CODEREVIEW_PLUGIN] as const;
export const L2A_PLUGINS = [...BUILTIN_L2A, ...PRIVATE_L2A] as const;
export type L2aPlugin = (typeof L2A_PLUGINS)[number];
export const isL2a = (id: string): id is L2aPlugin => (L2A_PLUGINS as readonly string[]).includes(id);
// 服务端插件代码实际的使用范围与数据归属 (#198): 清单的 tenancy 必须与这里一致 (市场 CI 与放行都核对)
// #200 起所有插件按账号独享: 每个账号自己启用, 自己配置, 数据归自己 (宿主按调用者账号门控, 数据按账号分开存)
export const L2A_TENANCY = {
  [TODO_PLUGIN]: { audience: "all", data: "own" },
  [GITHUB_PLUGIN]: { audience: "all", data: "own" },
  [GH_PLUGIN_ID]: { audience: "all", data: "own" },
  [HXOA_PLUGIN]: { audience: "all", data: "own" },
  [CLOUD_AGENT_PLUGIN]: { audience: "all", data: "own" },
  [KIT_PLUGIN]: { audience: "all", data: "own" },
  [METRO_PLUGIN]: { audience: "all", data: "own" },
  [BGM_PLUGIN]: { audience: "all", data: "own" },
  [MAIL_PLUGIN]: { audience: "all", data: "own" },
  [DRIVE_PLUGIN]: { audience: "all", data: "own" },
  [HOSTS_PLUGIN]: { audience: "all", data: "own" },
  [CODEREVIEW_PLUGIN]: { audience: "all", data: "own" },
  ...PRIVATE_L2A_TENANCY,
} as const satisfies Record<L2aPlugin, PluginTenancy>;
// 放行带服务端代码但这次部署里没有的插件
export const CODE_NEEDS_DEPLOY = "plugin_needs_deploy";
// 启用时 requires 没有提供者, 或停用会让别的插件的 requires 断掉 (#176): 不连带开关, 让用户先处理
export const CODE_NEEDS_DEPS = "plugin_needs_deps";
// 内核按能力取的插件服务 (#1912): 与 L2A_TENANCY 同属这次部署的登记, 内核按能力名查 (server/src/plugins/caps.ts), 不点名插件
// agent-gateway: 账号的云 Agent 网关 (of(uid) 拿该账号的网关服务); workspace-link: 本机工作区映射 (hxoad 接入, 推送与提醒)
export const CAP_AGENT_GATEWAY = "agent-gateway";
export const CAP_WORKSPACE_LINK = "workspace-link";
export const L2A_CAPS: Readonly<Record<string, L2aPlugin>> = { [CAP_AGENT_GATEWAY]: CLOUD_AGENT_PLUGIN, [CAP_WORKSPACE_LINK]: HXOA_PLUGIN };
