import { ITEM_PLUGIN_VIEW, QUERY_CLIENT, QUERY_CLIENT_BUILD, clientLevel, narrowSpace, parseClient, type ClientFit, type ClientRef, type Item, type PluginManifest, type Space } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { Attachment } from "../sockets";

// 按端兼容 (#156): 请求或连接是哪个端, 插件在这个端上的级别, 工作台按端裁剪; 不支持的端不给界面, 数据照常
const ANDROID: ClientRef = { kind: "android" };
export const PLUGIN_ORIGIN = "plugin:";

/** 请求地址上带的端与构建号; 没带 (老客户端都是安卓) 当安卓, 构建号未知。 */
export const clientOfUrl = (url: URL): ClientRef => parseClient(url.searchParams.get(QUERY_CLIENT), url.searchParams.get(QUERY_CLIENT_BUILD)) ?? ANDROID;
/** 长连接上记下的端与构建号, 规则同 clientOfUrl。 */
export const clientOfAtt = (a: Attachment): ClientRef => (a.client ? { kind: a.client, ...(a.cb ? { build: a.cb } : {}) } : ANDROID);

/** 握手时记到连接上的字段; 没带 client 的不记。 */
export function attClient(url: URL): Pick<Attachment, "client" | "cb"> {
  const ref = parseClient(url.searchParams.get(QUERY_CLIENT), url.searchParams.get(QUERY_CLIENT_BUILD));
  return ref ? { client: ref.kind, ...(ref.build ? { cb: ref.build } : {}) } : {};
}

export const fitOf = (m: Pick<PluginManifest, "clients" | "engines">, ref: ClientRef): ClientFit => clientLevel(m, ref.kind, ref.build);

/** 工作台对这个端的样子: 插件工作台在不支持的端上不给, 写了组件级 clients 的按端裁剪。 */
export function spaceFor<T extends Space>(core: Core, space: T, ref: ClientRef): T | null {
  const id = space.origin?.startsWith(PLUGIN_ORIGIN) ? space.origin.slice(PLUGIN_ORIGIN.length) : undefined;
  const m = id ? core.kernel.get(id)?.manifest : undefined;
  if (m && fitOf(m, ref).level === "unsupported") return null;
  const s = legacyViews(core, space);
  return s ? narrowSpace(s, ref.kind) : null;
}

/** 插件 widgets 面板里已经放了的界面 (这些界面有自己的插件空间)。 */
const widgetViews = (m: PluginManifest | undefined): Set<string> =>
  new Set((m?.contributes?.widgets ?? []).flatMap((w) => w.panel?.items ?? []).filter((it) => it.type === ITEM_PLUGIN_VIEW).map((it) => String(it.props?.view)));

/**
 * 存量工作台里已删掉的旧组件类型: 有插件的界面声明 legacy 取代它, 就按那个界面显示 (#209);
 * 这个界面已经在插件自己的组件空间里时直接拿掉旧组件, 免得同一块看板出现两次, 拿空了的面板与工作台一起不给。
 */
function legacyViews<T extends Space>(core: Core, space: T): T | null {
  const swapTo = new Map<string, Item["props"]>();
  const drop = new Set<string>();
  for (const p of core.kernel.list()) {
    const m = core.kernel.get(p.id)?.manifest;
    const shown = widgetViews(m);
    for (const v of m?.contributes?.views ?? []) if (v.legacy) (shown.has(v.id) ? drop.add(v.legacy) : swapTo.set(v.legacy, { plugin: p.id, view: v.id }));
  }
  const hit = (it: Item) => swapTo.has(it.type) || drop.has(it.type);
  if (!space.panels.some((p) => p.items.some(hit))) return space;
  const swap = (it: Item): Item => (swapTo.has(it.type) ? { ...it, type: ITEM_PLUGIN_VIEW, props: { ...it.props, ...swapTo.get(it.type) } } : it);
  const panels = space.panels.flatMap((p) => {
    const items = p.items.filter((it) => !drop.has(it.type)).map(swap);
    return items.length || items.length === p.items.length ? [{ ...p, items }] : [];
  });
  return panels.length ? { ...space, panels } : null;
}

/** 推一个工作台的变化给主人的界面连接, 每个端各给各的。 */
export function pushSpace(core: Core, space: Space): void {
  core.sockets.toV1ClientsBy((a) => {
    const s = spaceFor(core, space, clientOfAtt(a));
    return s ? { t: "space_update", id: space.id, space: s } : null;
  });
}
