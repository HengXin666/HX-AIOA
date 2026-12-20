import { mappingRepo } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { refreshScope } from "../repo/points";
import type { HxoaHub } from "./plugin";

// 切点 repo.inherit 的 hxoa 切面 (#845): 外层没给仓库时, 按群 > 域 > 项目 最近一层映射取第一个 GitHub 远端
export const REPO_ASPECTS: GrantAdvices<HxoaHub> = {
  "repo.inherit": async (hub, jp, next) => {
    const out = await next();
    if (out.repo) return out;
    const repo = mappingRepo(hub.mappings.resolve(jp.input.place));
    return repo ? { repo } : out;
  },
};

// 补算的版本: 上线前建的映射与群一次补上继承仓库, 之后只在映射与位置变时算
const BACKFILL = "repo-inherit-845";

/** 唤醒时跑一次 (有标记就跳过, 只多读一行): 每条映射的范围重算一遍。 */
export async function backfillRepos(core: Core, hub: HxoaHub): Promise<void> {
  if (hub.mappings.flagged(BACKFILL)) return;
  for (const m of hub.mappings.all()) await refreshScope(core, m.scope);
  hub.mappings.flag(BACKFILL);
}
