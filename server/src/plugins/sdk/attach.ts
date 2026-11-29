import type { Core } from "../../core";
import type { Env } from "../../env";
import type { Pipeline } from "../../pipeline";
import { SERVER_PLUGINS, type ServerPlugins } from "../registry";
import { PluginHost } from "./host";
import { pipelineExt } from "./pipeline-ext";

/** Hub 构造时调一次: 建插件宿主并把它接进消息流水线。 */
export function attachPlugins(pipeline: Pipeline, env: Env, sql: SqlStorage, storage: DurableObjectStorage, core: () => Core): PluginHost<ServerPlugins> {
  pipeline.ext = pipelineExt(core);
  return new PluginHost(SERVER_PLUGINS, env, sql, storage, core);
}
