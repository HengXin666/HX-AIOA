import { HOSTS_PLUGIN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.hosts/plugin.json";
import { CODE_FORBIDDEN, ERR_FORBIDDEN } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail } from "../http";
import { defineServerPlugin, type ActionFn } from "../plugins/sdk/types";
import { ownerData } from "../plugins/who";

// 主机 (#1359 认领资源下的 主机 / 终端 / Docker 页): 服务端只带给 Agent 的只读动作 (#1912), 数据仍是内核的探针与指标
const mustRead = (c: ReqCtx) => {
  if (!ownerData(c, false)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
};

const list: ActionFn<null> = (_s, _u, _a, c) => (mustRead(c), { hosts: c.core.metrics.hostsFrame().hosts });

const metrics: ActionFn<null> = (_s, _u, a, c) => {
  mustRead(c);
  const subject = typeof a.subject === "string" ? a.subject.trim() : "";
  return { metrics: subject ? c.core.metrics.latestOf([subject]) : c.core.metrics.latestAll() };
};

export const hostsPlugin = defineServerPlugin({
  id: HOSTS_PLUGIN,
  manifest,
  create: () => null,
  actions: { list, metrics },
});
