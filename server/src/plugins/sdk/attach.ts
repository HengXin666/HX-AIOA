import type { Core } from "../../core";
import type { Env } from "../../env";
import type { Pipeline } from "../../pipeline";
import type { Timers } from "../../timers";
import { SERVER_PLUGINS, type ServerPlugins } from "../registry";
import { PluginHost } from "./host";
import { pipelineExt } from "./pipeline-ext";

/** Hub 构造时调一次: 建插件宿主并把它接进消息流水线; ready 给了 (插件数据还在从 D1 装入, #1438) 等它完成再启动。 */
export function attachPlugins(pipeline: Pipeline, env: Env, sql: SqlStorage, storage: DurableObjectStorage, timers: Timers, core: () => Core, ready?: Promise<void>): PluginHost<ServerPlugins> {
  pipeline.ext = pipelineExt(core);
  pipeline.core = core;
  const host = new PluginHost(SERVER_PLUGINS, env, sql, storage, core, timers);
  // 构造函数里 core 还没就绪, 等这一轮同步代码跑完再启动
  if (ready) void ready.then(() => host.boot());
  else queueMicrotask(() => host.boot());
  return host;
}
