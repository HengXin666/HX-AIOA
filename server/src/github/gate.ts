import { GITHUB_PLUGIN } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GithubService } from "./service";

/** GitHub 数据属于整个部署 (一个 GITHUB_TOKEN), 跟主人的启用状态走; 只查内核内存, 不查库。 */
export const githubOn = (core: Core): boolean => core.l2a.on(GITHUB_PLUGIN);

export const githubOf = (core: Core): GithubService => core.l2a.get(GITHUB_PLUGIN);

/** 旧名: 插件没启用时的 404, 现在是插件宿主的通用实现。 */
export { pluginOff as githubOff } from "../plugins/sdk/gate";
