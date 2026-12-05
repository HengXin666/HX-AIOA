import { DM_PROJECT_ID, type ChatMeta, type DomainView, type PlaceView, type ProjectsView } from "@hx-aioa/protocol";
import { findProject, projectKeyOf } from "../../core/projects-model";

// 项目内消息列表的纯逻辑 (#347, 对照安卓 D3 #309 与隔离 #343): 只列当前项目的群, 自测 layout.check.ts

/** 当前项目的范围: 群 (未加入时用服务端给的名字补行), 域, 我在不在项目里, 能不能管理 (照搬服务端)。 */
export type Scope = { rows: ChatMeta[]; domains: DomainView[]; domainOf: (channel: string) => string | undefined; joined: boolean; manage: boolean };

const EMPTY_SCOPE: Scope = { rows: [], domains: [], domainOf: () => undefined, joined: false, manage: false };
const stub = (p: PlaceView): ChatMeta => ({ channel: p.channel, ...(p.title ? { title: p.title } : {}), ...(p.avatar ? { avatar: p.avatar } : {}), updated: 0 });

export function scopeOf(view: ProjectsView, current: string, metas: readonly ChatMeta[]): Scope {
  if (current === DM_PROJECT_ID) return { ...EMPTY_SCOPE, rows: metas.filter((c) => projectKeyOf(view, c.channel) === DM_PROJECT_ID), joined: true };
  const p = findProject(view, current);
  if (!p) return EMPTY_SCOPE;
  const byChannel = new Map(metas.map((c) => [c.channel, c]));
  const domainOf = new Map(p.chats.map((c) => [c.channel, c.domain]));
  return {
    rows: p.chats.map((c) => byChannel.get(c.channel) ?? stub(c)),
    domains: [...p.domains].sort((a, b) => a.ord - b.ord),
    domainOf: (channel) => domainOf.get(channel),
    joined: p.role !== undefined,
    manage: p.manage,
  };
}

// 消息列表的一项: 会话, 域 (一行, 点开是其下的群), 置顶折叠条
export type Entry = { kind: "conv"; c: ChatMeta; pinned: boolean } | { kind: "domain"; domain: DomainView; rows: ChatMeta[] } | { kind: "fold"; hidden: number; open: boolean };

export const PINS_SHOWN = 3;
export type Filter = { channels?: ReadonlySet<string>; unread: boolean; q: string };

/**
 * 排列: 置顶在上 (超过 3 个折叠), 再是没有域的群 (按最近), 最后每个域一行 (按 ord, 域里不含置顶的群)。
 * 有筛选 (标签 / 未读 / 搜索) 时不分域, 命中的会话直接列出。
 */
export function layoutList(scope: Scope, f: Filter, order: (c: ChatMeta) => number, unread: (c: ChatMeta) => boolean, match: (c: ChatMeta) => boolean, pinsOpen: boolean): Entry[] {
  const byOrder = (a: ChatMeta, b: ChatMeta) => order(b) - order(a);
  const conv = (c: ChatMeta): Entry => ({ kind: "conv", c, pinned: Boolean(c.pinned) });
  if (f.channels || f.unread || f.q) {
    const hit = scope.rows.filter((c) => (!f.channels || f.channels.has(c.channel)) && (!f.unread || unread(c)) && (!f.q || match(c)));
    return [...hit.filter((c) => c.pinned).sort(byOrder), ...hit.filter((c) => !c.pinned).sort(byOrder)].map(conv);
  }
  const pinned = scope.rows.filter((c) => c.pinned).sort(byOrder);
  const shown = pinsOpen || pinned.length <= PINS_SHOWN ? pinned : pinned.slice(0, PINS_SHOWN);
  const out: Entry[] = shown.map(conv);
  if (pinned.length > PINS_SHOWN) out.push({ kind: "fold", hidden: pinned.length - PINS_SHOWN, open: pinsOpen });
  const rest = scope.rows.filter((c) => !c.pinned).sort(byOrder);
  out.push(...rest.filter((c) => !scope.domainOf(c.channel)).map(conv));
  for (const domain of scope.domains) out.push({ kind: "domain", domain, rows: rest.filter((c) => scope.domainOf(c.channel) === domain.id) });
  return out;
}
