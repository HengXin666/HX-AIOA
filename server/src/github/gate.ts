import { GITHUB_PLUGIN } from "@hx-aioa/protocol";
import type { Core, Principal } from "../core";
import { dataAcctOf } from "../plugins/who";
import type { GithubAcct } from "./acct";
import type { GithubService } from "./service";

/** GitHub 接入按账号独享 (#200): 给了 uid 看这个账号的启用, 不给看有没有任何账号启用; 只查内核内存, 不查库。 */
export const githubOn = (core: Core, uid?: string): boolean => core.l2a.on(GITHUB_PLUGIN, uid);

export const githubOf = (core: Core): GithubService => core.l2a.get(GITHUB_PLUGIN);

/** 请求方所属账号的 GitHub 数据: 主人与子号是自己的, key 用建它的账号的。 */
export const githubFor = (core: Core, who: Principal): GithubAcct => githubOf(core).of(dataAcctOf(core, who));

/** 旧名: 插件没启用时的 404, 现在是插件宿主的通用实现。 */
export { pluginOff as githubOff } from "../plugins/sdk/gate";
