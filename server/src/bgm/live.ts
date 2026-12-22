import { BGM_PLUGIN } from "@hx-aioa/protocol";
import { pushPData } from "../plugins/notify";
import type { PluginContext } from "../plugins/sdk/types";
import { BGM_COLL } from "./constants";

/** 写成功后推 pdata_sync: 各端开着的番剧界面 (refresh.data) 经 WebSocket 重取, 不轮询; 单测没给 ctx 时跳过。 */
export function changed(ctx: PluginContext | undefined, uid: string): void {
  const core = ctx?.core?.();
  if (core) pushPData(core, uid, BGM_PLUGIN, BGM_COLL, Date.now());
}
