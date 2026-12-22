import { KB_REPO_LABEL, KB_REPO_SOURCES, isKbRepoSource, kbRank, type CtxGrant, type KbHit } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { wsGranted } from "./grant-link";
import type { LinkRow } from "./mapping";
import { grantPlace } from "./mapping-api";
import type { HxoaHub } from "./plugin";

// 知识库机器侧来源 (#970 片 1, docs/design/workspace-knowledge.md 第 4 到 6 节): repo / pr 的索引在 hxoad 本机, AIOA 0 新表 0 行写;
// 只给授权带工作区标记的令牌 (口径 4), 只问它授权关联到的那些工作区, 不越界。

/** 问的顺序: 授权所在映射的机器顺序 (#749), 不在映射里的关联排后; 同一台同一工作区只问一次。 */
function machines(core: Core, hub: HxoaHub, grant: CtxGrant, links: readonly LinkRow[]): LinkRow[] {
  const place = grantPlace(core, grant.scope);
  const binds = (place && hub.mappings.resolve(place)?.mapping.binds) || [];
  const rank = (l: LinkRow) => {
    const i = binds.findIndex((b) => b.conn === l.conn && b.ws === l.ws);
    return i < 0 ? binds.length : i;
  };
  const seen = new Set<string>();
  return [...links].sort((a, b) => rank(a) - rank(b)).filter((l) => (seen.has(`${l.conn}/${l.ws}`) ? false : (seen.add(`${l.conn}/${l.ws}`), true)));
}

/** 依次问, 第一台答上的为准; 404 是旧版 hxoad 没有检索接口 (当没有命中, 不算离线); 其余失败回落下一台; 都没答上且有连不上的给 offline。 */
async function ask(hub: HxoaHub, list: readonly LinkRow[], q: string, limit: number): Promise<{ hits: KbHit[]; offline: boolean }> {
  let down = false;
  for (const l of list) {
    try {
      return { hits: await hub.of(l.owner).kbSearch(l.conn, l.ws, q, limit), offline: false };
    } catch (e) {
      if (!(e instanceof ApiFail && e.status === 404)) down = true;
    }
  }
  return { hits: [], offline: down };
}

/** 切点 ws.knowledge.sources / ws.knowledge.search 上 hxoa 插件的一层。 */
export const KB_ASPECTS: GrantAdvices<HxoaHub> = {
  // 授权带工作区标记的才列 repo / pr; 标记在但一个工作区都没接上 (接入时全跳过, #926) 标不可用
  "ws.knowledge.sources": async (hub, jp, next, ctx) => {
    const out = await next();
    const links = hub.mappings.linksByGrant(jp.input.grant.id);
    if (!wsGranted(ctx.core(), jp.input.grant, links)) return out;
    return { sources: [...out.sources, ...KB_REPO_SOURCES.map((id) => ({ id, name: KB_REPO_LABEL[id], ok: links.length > 0 }))] };
  },
  // 要了 repo / pr 才问 hxoad; 命中与 AIOA 侧的一起排序截断
  "ws.knowledge.search": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const out = await next();
    const want = x.sources.filter(isKbRepoSource);
    if (!want.length) return out;
    const core = ctx.core();
    const links = hub.mappings.linksByGrant(x.grant.id);
    if (!links.length || !wsGranted(core, x.grant, links)) return out;
    const r = await ask(hub, machines(core, hub, x.grant, links), x.q, x.limit);
    const mine = r.hits.filter((h) => (want as string[]).includes(h.source));
    return { ...out, hits: kbRank([...out.hits, ...mine], x.limit), ...(r.offline ? { repoOffline: true } : {}) };
  },
};
