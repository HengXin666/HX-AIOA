import { BGM_PLUGIN, CLOUD_AGENT_PLUGIN, CODEREVIEW_PLUGIN, DRIVE_PLUGIN, GH_PLUGIN_ID, GITHUB_PLUGIN, HOSTS_PLUGIN, HXOA_PLUGIN, KIT_PLUGIN, MAIL_PLUGIN, METRO_PLUGIN, TODO_PLUGIN, type L2aPlugin } from "@hx-aioa/protocol";
import { bgmPlugin } from "../bgm/plugin";
import { cloudAgentPlugin } from "../cloud-agent/plugin";
import { codeReviewPlugin } from "../codereview/plugin";
import { drivePlugin } from "../drive/plugin";
import { ghPlugin } from "../gh/plugin";
import { githubPlugin } from "../github/plugin";
import { hostsPlugin } from "../hosts/plugin";
import { hxoaPlugin } from "../hxoa/plugin";
import { kitPlugin } from "../kit/plugin";
import { mailPlugin } from "../mail/plugin";
import { metroPlugin } from "../metro/plugin";
import { PRIVATE_SERVER_PLUGINS } from "../private/registry";
import type { ServerPluginDef } from "./sdk/types";
import { todoPlugin } from "./todo-plugin";

/**
 * 这次部署编进去的服务端插件 (L2a)。新插件: 在自己目录写 plugin.ts (defineServerPlugin),
 * 再在 protocol 的 L2A_PLUGINS 与这里各加一行; 漏了任一处 tsc 会报错。内核其它文件不用改。
 * 私有源的服务端插件 (#207) 不在这里写: 构建时由 tools/private-plugins.ts 挂到 ../private 并生成登记表。
 */
export const SERVER_PLUGINS = {
  [TODO_PLUGIN]: todoPlugin,
  [GITHUB_PLUGIN]: githubPlugin,
  [GH_PLUGIN_ID]: ghPlugin,
  [HXOA_PLUGIN]: hxoaPlugin,
  [CLOUD_AGENT_PLUGIN]: cloudAgentPlugin,
  [KIT_PLUGIN]: kitPlugin,
  [METRO_PLUGIN]: metroPlugin,
  [BGM_PLUGIN]: bgmPlugin,
  [MAIL_PLUGIN]: mailPlugin,
  [DRIVE_PLUGIN]: drivePlugin,
  [HOSTS_PLUGIN]: hostsPlugin,
  [CODEREVIEW_PLUGIN]: codeReviewPlugin,
  ...PRIVATE_SERVER_PLUGINS,
} satisfies Record<L2aPlugin, ServerPluginDef<any>>;

export type ServerPlugins = typeof SERVER_PLUGINS;
