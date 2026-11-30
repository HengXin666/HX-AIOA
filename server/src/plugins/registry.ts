import { CLOUD_AGENT_PLUGIN, GH_PLUGIN_ID, GITHUB_PLUGIN, HXOA_PLUGIN, MMB_PLUGIN, TODO_PLUGIN, type L2aPlugin } from "@hx-aioa/protocol";
import { cloudAgentPlugin } from "../cloud-agent/plugin";
import { ghPlugin } from "../gh/plugin";
import { githubPlugin } from "../github/plugin";
import { hxoaPlugin } from "../hxoa/plugin";
import { mmbPlugin } from "../mmb/plugin";
import type { ServerPluginDef } from "./sdk/types";
import { todoPlugin } from "./todo-plugin";

/**
 * 这次部署编进去的服务端插件 (L2a)。新插件: 在自己目录写 plugin.ts (defineServerPlugin),
 * 再在 protocol 的 L2A_PLUGINS 与这里各加一行; 漏了任一处 tsc 会报错。内核其它文件不用改。
 */
export const SERVER_PLUGINS = {
  [TODO_PLUGIN]: todoPlugin,
  [GITHUB_PLUGIN]: githubPlugin,
  [GH_PLUGIN_ID]: ghPlugin,
  [HXOA_PLUGIN]: hxoaPlugin,
  [CLOUD_AGENT_PLUGIN]: cloudAgentPlugin,
  [MMB_PLUGIN]: mmbPlugin,
} satisfies Record<L2aPlugin, ServerPluginDef<any>>;

export type ServerPlugins = typeof SERVER_PLUGINS;
