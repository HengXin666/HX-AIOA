import {
  CLIENT_CAPS,
  MOUNTS_POINT,
  uniqueMounts,
  PATH_PLUGIN_SLOT,
  PATH_PLUGIN_VIEW_DIAG,
  QUERY_SLOT_CTX,
  QUERY_SLOT_ONLY,
  QUERY_SLOT_PLUGIN,
  checkPluginView,
  checkSlotView,
  isSlotId,
  lintPluginView,
  slotCtx,
  type PluginView,
  type SlotId,
  type SlotItem,
  type SlotReply,
} from "@hx-aioa/protocol";
import { CODE_NOT_FOUND, GET } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, etagged, pathParam } from "../http";
import { acct, effective } from "./allow-common";
import { clientOfUrl } from "./client";
import { noteView, viewDiag } from "./view-diag";

// 插槽批量接口 (#214): 一次给这个插槽里本账号全部挂载的界面, 带 ETag (没变回 304), 省客户端请求与 DO 唤醒;
// 一个插件出错或超时只在它那一项给 error, 不挡别的挂载。ETag 只省回包, 界面仍要画 (插件数据没有统一的版本号), 所以客户端只取要显示的那几项。
const MAX_CTX_JSON = 1000;
// 一个插件慢不能拖住整个插槽: 单项超时就给 error
const ITEM_TIMEOUT_MS = 4000;
const MAX_ONLY = 32;

function readCtx(c: ReqCtx, slot: SlotId): Record<string, string> {
  const raw = c.url.searchParams.get(QUERY_SLOT_CTX);
  if (!raw || raw.length > MAX_CTX_JSON) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? slotCtx(slot, v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** 本端能画这个插槽吗: 能力表 slots 登记了, 且不晚于请求方构建号 (没带构建号按能画算)。 */
function slotOn(c: ReqCtx, slot: SlotId): boolean {
  const ref = clientOfUrl(c.url);
  const since = CLIENT_CAPS[ref.kind].slots[slot];
  return since !== undefined && (ref.build === undefined || since <= ref.build);
}

async function one(c: ReqCtx, uid: string, slot: SlotId, m: SlotItem & { view: string }, ctx: Record<string, string>): Promise<SlotItem> {
  try {
    if (!c.core.l2a.hasView(m.plugin, m.view)) return { ...m, error: "这次部署里没有这个界面" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("插件界面超时")), ITEM_TIMEOUT_MS)));
    const v: PluginView = await Promise.race([c.core.l2a.view(m.plugin, m.view, uid, { slot, ctx }), late]).finally(() => timer !== undefined && clearTimeout(timer));
    const errs = [...checkPluginView(v), ...checkSlotView(slot, v)];
    noteView(uid, m.plugin, m.view, errs, lintPluginView(v));
    return errs.length ? { ...m, error: `界面不合法: ${errs.slice(0, 3).join("; ")}` } : { ...m, view$: v };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    noteView(uid, m.plugin, m.view, [msg], []);
    return { ...m, error: msg };
  }
}

const hash = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
};

async function getSlot(c: ReqCtx): Promise<Response> {
  const uid = acct(c);
  const slot = pathParam(c.params, 0);
  if (!isSlotId(slot)) throw new ApiFail(404, CODE_NOT_FOUND, "没有这个插槽");
  if (!slotOn(c, slot)) return etagged(c.req, "none", () => ({ slot, items: [] }) satisfies SlotReply);
  const ctx = readCtx(c, slot);
  // ?plugin= 只要一个插件的 (插件详情), ?only= 只要这几项挂载 (总览勾选的卡片): 不渲染用不到的界面
  const plugin = c.url.searchParams.get(QUERY_SLOT_PLUGIN);
  const only = c.url.searchParams.get(QUERY_SLOT_ONLY)?.split(",").filter(Boolean).slice(0, MAX_ONLY);
  const mounts = effective(c, uid, MOUNTS_POINT)
    // 宿主原生页 (host) 没有界面可取, 由端上自己画
    .filter((m) => m.slot === slot && m.view && m.client.level === "ok" && (!plugin || m.plugin === plugin) && (!only || only.includes(m.id)))
    .map((m) => ({ id: m.id, slot, view: m.view!, title: m.title ?? m.id, plugin: m.plugin, ...(m.icon ? { icon: m.icon } : {}), ...(m.summary ? { summary: m.summary } : {}), ...(m.order !== undefined ? { order: m.order } : {}) }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
  // 同一个界面在一个插槽只给一项 (#218), 清单没过校验 (开发安装) 也不会列两次
  const items = await Promise.all(uniqueMounts(mounts).map((m) => one(c, uid, slot, m, ctx)));
  const out: SlotReply = { slot, items };
  const body = JSON.stringify(out);
  return etagged(c.req, hash(body), () => out);
}

export const SLOT_ROUTES: Route[] = [route(GET, PATH_PLUGIN_SLOT, ROOM, getSlot), route(GET, PATH_PLUGIN_VIEW_DIAG, ROOM, viewDiag)];
