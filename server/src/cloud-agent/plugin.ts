import { CLOUD_AGENT_PLUGIN } from "@hx-aioa/protocol";
import { defineServerPlugin } from "../plugins/sdk/types";
import { cloudAgentRoutes } from "./api";
import { CloudAgentService } from "./service";
import { TIMER_WATCH, WatchStore, fire } from "./watch";

/**
 * 云 Agent 网关: 访问令牌只存服务端, 主人经这里管理接入, 分组, 对话与额度。
 * 清单在私有源, 不随部署打包; 网关地址由主人配置, 随代码声明 net:* (出网仍只走 ctx.fetch)。
 * 不挂长连接, 不长等: 发送只等受理, 回复由调用方按 messageId 轮询, 或登记给服务端用闹钟盯着 (实时提醒)。
 */
export const cloudAgentPlugin = defineServerPlugin({
  id: CLOUD_AGENT_PLUGIN,
  scope: "owner",
  manifest: { permissions: ["net:*"] },
  create: (ctx) => {
    const svc = new CloudAgentService(ctx.env, ctx.sql, ctx.table("gateway"), ctx.fetch);
    svc.watches = new WatchStore(ctx.sql, ctx.table("watch"));
    return svc;
  },
  routes: (ctx) => cloudAgentRoutes(ctx),
  // 实时提醒: 发出去的消息由插件闹钟按退避盯着, 回完往插件群发一条 (不挂长连接)
  timer: { names: [TIMER_WATCH], fire: (svc, _name, ctx) => fire(svc, svc.watches!, ctx) },
  purge: (svc) => svc.purge() + (svc.watches?.purge() ?? 0),
});
