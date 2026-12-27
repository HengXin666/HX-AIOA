import { DRIVE_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.drive/plugin.json";
import { defineServerPlugin } from "../plugins/sdk/types";
import { DRIVE_ACTIONS } from "./actions";

/** 网盘 (#1359 认领资源下的网盘页): 服务端只带给 Agent 的动作 (#1912), 界面与接口照旧在内核与 Worker。 */
export const drivePlugin = defineServerPlugin({
  id: DRIVE_PLUGIN,
  manifest,
  create: () => null,
  actions: DRIVE_ACTIONS,
});
