import { hxoaPrimaryRemote, mappingRepo, withBinds, type Mapping } from "@hx-aioa/protocol";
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

/** 唤醒时跑一次 (有标记就跳过, 只多读一行): 老绑定补主远端原始地址, 每条映射的范围重算一遍。 */
export async function backfillRepos(core: Core, hub: HxoaHub): Promise<void> {
  if (hub.mappings.flagged(BACKFILL)) return;
  for (const m of hub.mappings.all()) {
    await withRemote(hub, m);
    await refreshScope(core, m.scope);
  }
  hub.mappings.flag(BACKFILL);
}

/** 老绑定只有小写的逻辑键: 用建映射人的管理令牌读一次那台的工作区, 补上原始远端 (显示原样大小写); 读不到就照旧用逻辑键。 */
async function withRemote(hub: HxoaHub, m: Mapping): Promise<void> {
  if (m.binds.every((b) => b.remote || !b.key)) return;
  const svc = hub.of(m.owner);
  const states = new Map(await Promise.all([...new Set(m.binds.map((b) => b.conn))].map(async (id) => [id, await svc.state(id).catch(() => null)] as const)));
  const binds = m.binds.map((b) => {
    if (b.remote || !b.key) return b;
    const ws = states.get(b.conn)?.workspaces.find((w) => w.id === b.ws);
    const remote = ws && hxoaPrimaryRemote(ws.remotes ?? [])?.url;
    return remote ? { ...b, remote } : b;
  });
  if (binds.some((b, i) => b !== m.binds[i])) hub.mappings.put(withBinds(m, binds));
}
