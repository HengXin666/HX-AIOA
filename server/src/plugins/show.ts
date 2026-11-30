import { SHA256_RE, assetUrl, clientFieldsError, pluginFacets, showError, type ClientKind, type GalleryShot, type PluginCategory, type PluginEntry, type PluginFacets } from "@hx-aioa/protocol";
import type { Located } from "./market";

// 市场展示 (#203): 列表与详情的图标, 截图, 分类, 标签, 分面都从索引条目 (内嵌清单 + 图片 sha256) 算, 不额外拉
type Shown = Pick<PluginEntry, "tags" | "category" | "iconUrl" | "facets">;
type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** 内嵌清单里的展示字段; 格式不对 (第三方源的脏数据) 整组不要。 */
function showOf(m: Raw): Raw {
  const pick: Raw = {};
  for (const k of ["icon", "iconImage", "gallery", "category", "tags"]) if (m[k] !== undefined) pick[k] = m[k];
  return showError(pick) ? {} : pick;
}

/** 图片的代理地址: 只有索引里登记了 sha256 的才给。 */
function urlOf(l: Located, path: unknown): string | undefined {
  const sha = typeof path === "string" ? l.entry.assets?.[path] : undefined;
  return sha && SHA256_RE.test(sha) ? assetUrl(l.entry.id, l.entry.version, path as string, sha) : undefined;
}

/** 分面: 有内嵌清单按清单算; 没有 (第三方源只给了索引) 只按索引里的端字段算平台。 */
function facetsOf(l: Located): PluginFacets {
  const m = isObj(l.entry.manifest) ? l.entry.manifest : {};
  const clients = clientFieldsError({ clients: m.clients }) === null ? (m.clients as PluginEntry["clients"]) : undefined;
  const perms = Array.isArray(m.permissions) ? m.permissions.filter((p): p is string => typeof p === "string") : [];
  const svc = (v: unknown) => (isObj(v) ? (v as Record<string, string>) : undefined);
  return pluginFacets({ clients: clients ?? l.entry.clients, agent: m.agent, server: m.server === true, permissions: perms, requires: svc(m.requires), optional: svc(m.optional) });
}

/** 列表条目的展示字段。 */
export function showFields(l: Located): Shown {
  const m = isObj(l.entry.manifest) ? showOf(l.entry.manifest) : {};
  const entryTags = showError({ tags: l.entry.tags }) ? undefined : l.entry.tags;
  const tags = (m.tags as string[] | undefined) ?? entryTags;
  const iconUrl = urlOf(l, m.iconImage);
  return { ...(tags?.length ? { tags } : {}), ...(m.category ? { category: m.category as PluginCategory[] } : {}), ...(iconUrl ? { iconUrl } : {}), facets: facetsOf(l) };
}

/** 详情的截图: 请求方这个端的排前面, 没登记 sha256 的跳过。 */
export function galleryOf(l: Located, kind?: ClientKind): GalleryShot[] {
  const m = isObj(l.entry.manifest) ? showOf(l.entry.manifest) : {};
  const list = (m.gallery as { src: string; caption?: string; client?: ClientKind }[] | undefined) ?? [];
  const shots = list.flatMap((g) => {
    const url = urlOf(l, g.src);
    return url ? [{ url, ...(g.caption ? { caption: g.caption } : {}), ...(g.client ? { client: g.client } : {}) }] : [];
  });
  return kind ? [...shots.filter((s) => s.client === kind), ...shots.filter((s) => s.client !== kind)] : shots;
}
