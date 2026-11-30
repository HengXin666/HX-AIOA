// 插件 (#167, 对照安卓 settings/PluginApi.kt): 市场内容由服务端去仓库拉, Web 只和自己的服务端说话。
// 列表与贡献接口带上 client=web&cb=<构建号>, 服务端据此给每项算按端兼容 (#156)。
import {
  isRisky,
  PATH_PLUGIN,
  PATH_PLUGIN_ALLOW,
  PATH_PLUGIN_ALLOW_LIST,
  PATH_PLUGIN_CHOICE,
  PATH_PLUGIN_DEV,
  PATH_PLUGIN_DEV_MODE,
  PATH_PLUGIN_DEFAULT_ON,
  PATH_PLUGIN_SOURCES,
  PATH_PLUGIN_TRUST_LIST,
  PATH_PLUGIN_ENABLED,
  PATH_PLUGIN_TRUST,
  PATH_PLUGIN_TRUST_SOURCE,
  PATH_PLUGIN_INSTALL,
  PATH_PLUGIN_UPDATE,
  PATH_PLUGINS,
  QUERY_CLIENT,
  QUERY_CLIENT_BUILD,
  type MarketSourceList,
  type PluginAllowView,
  type PluginDefaultOnSet,
  type PluginDetail,
  type PluginInstalled,
  type PluginList,
  type PluginTrustSet,
  type PluginTrustView,
  type SourceTrustSet,
} from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { accessToken, api, fill } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

export type PluginItem = PluginList["plugins"][number];
export type Detail = PluginDetail & {
  enabled: boolean;
  choices: Record<string, string>;
  risky: string[];
  singles: string[];
};

const PUT = "PUT";
const DELETE = "DELETE";
const POST = "POST";
const SINGLE_PREFIX = "core.";
const client = () =>
  `${QUERY_CLIENT}=web&${QUERY_CLIENT_BUILD}=${__WEB_BUILD__.web}`;
const send = (path: string, method: string, body?: unknown) =>
  api<unknown>(path, {
    method,
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
        }),
  });

/** 放行, 撤销, 启用, 换版本时服务端推 plugin_update; 页面据此重拉 */
export const pluginsChanged = new Emitter<string>();
let attached = false;
function attach() {
  if (attached) return;
  attached = true;
  link.frames.on((f) => {
    if (f.t === "plugin_update" && typeof f.id === "string")
      pluginsChanged.emit(f.id);
  });
}

/** 变更计数: 每次推送或本页操作后 +1, 给 useEffect 当依赖 */
export function usePluginRev(): [number, () => void] {
  const [rev, setRev] = useState(0);
  useEffect(() => {
    attach();
    return pluginsChanged.on(() => setRev((n) => n + 1));
  }, []);
  return [rev, () => setRev((n) => n + 1)];
}

export const list = () => api<PluginList>(`${PATH_PLUGINS}?${client()}`);

export async function detail(id: string): Promise<Detail> {
  const [d, view] = await Promise.all([
    api<PluginDetail>(`${fill(PATH_PLUGIN, id)}?${client()}`),
    api<PluginAllowView>(PATH_PLUGIN_ALLOW_LIST).catch(() => null),
  ]);
  const m = d.manifest as PluginDetail["manifest"] & {
    permissions?: string[];
    contributes?: Record<string, unknown>;
    provides?: Record<string, unknown>;
  };
  const points = Object.keys(m.contributes ?? {}).filter((k) =>
    k.startsWith(SINGLE_PREFIX),
  );
  return {
    ...d,
    enabled: Boolean(view?.enabled.includes(id)),
    choices: view?.choices ?? {},
    risky: (m.permissions ?? []).filter(isRisky),
    singles: [...points, ...Object.keys(m.provides ?? {})],
  };
}

export const allow = (id: string, digest?: string) =>
  send(fill(PATH_PLUGIN_ALLOW, id), PUT, digest ? { digest } : {});
export const revoke = (id: string) => send(fill(PATH_PLUGIN_ALLOW, id), DELETE);
export const setEnabled = (id: string, on: boolean) =>
  send(fill(PATH_PLUGIN_ENABLED, id), on ? PUT : DELETE, on ? {} : undefined);
/** 停用并清掉本账号在这个插件下的全部数据 (?purge=1) */
export const disablePurge = (id: string) =>
  send(`${fill(PATH_PLUGIN_ENABLED, id)}?purge=1`, DELETE);
/** 新账号/成员默认启用 (只有主人): 打开时服务端立即给还没表过态的成员启用 */
export const setDefaultOn = (id: string, on: boolean) =>
  api<PluginDefaultOnSet>(fill(PATH_PLUGIN_DEFAULT_ON, id), {
    method: on ? PUT : DELETE,
  });
/** 始终信任列表 (只有主人) */
export const trustList = () => api<PluginTrustView>(PATH_PLUGIN_TRUST_LIST);
/** 市场源 (只有管理员) */
export const sources = () => api<MarketSourceList>(PATH_PLUGIN_SOURCES);
export const install = (id: string) =>
  api<PluginInstalled>(fill(PATH_PLUGIN_INSTALL, id), {
    method: POST,
    body: "{}",
    headers: { "content-type": "application/json" },
  });
export const update = (id: string) =>
  send(fill(PATH_PLUGIN_UPDATE, id), POST, {});
export const setAuto = (id: string, auto: boolean) =>
  send(fill(PATH_PLUGIN, id), "PATCH", { auto });
export const uninstall = (id: string) => send(fill(PATH_PLUGIN, id), DELETE);
export const choose = (point: string, plugin: string | null) =>
  send(fill(PATH_PLUGIN_CHOICE, point), PUT, { plugin });
export const devMode = () =>
  api<{ on: boolean; plugins?: unknown[] }>(PATH_PLUGIN_DEV_MODE);
export const setDevMode = (on: boolean) =>
  send(PATH_PLUGIN_DEV_MODE, PUT, { on });
/** 始终信任 (#202, 只有主人): 打开时服务端立即检查一次, 有结果就带回 */
export const setTrust = (id: string, on: boolean, major: boolean) =>
  on
    ? api<PluginTrustSet>(fill(PATH_PLUGIN_TRUST, id), {
        method: PUT,
        body: JSON.stringify({ major }),
        headers: { "content-type": "application/json" },
      })
    : send(fill(PATH_PLUGIN_TRUST, id), DELETE).then(() => null);
/** 整源信任 (#203, 只有主人, 只给私有源): 打开时服务端立即检查该源的插件一次 */
export const setSourceTrust = (source: string, on: boolean, major: boolean) =>
  on
    ? api<SourceTrustSet>(fill(PATH_PLUGIN_TRUST_SOURCE, source), {
        method: PUT,
        body: JSON.stringify({ major }),
        headers: { "content-type": "application/json" },
      })
    : send(fill(PATH_PLUGIN_TRUST_SOURCE, source), DELETE).then(() => null);

// 插件图标与截图 (#203): 服务端代理要鉴权, 拉成 blob 地址; 地址里带版本与 sha256, 内容不变, 按地址记一份
const assets = new Map<string, Promise<string | null>>();
export function assetBlob(url: string): Promise<string | null> {
  let p = assets.get(url);
  if (!p) {
    p = (async () => {
      const token = await accessToken();
      const res = await fetch(url, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      }).catch(() => null);
      if (!res?.ok) return null;
      return URL.createObjectURL(await res.blob());
    })();
    assets.set(url, p);
  }
  return p;
}

/** 拉一张代理图; 拉不到是 null, 调用方用兜底图标 */
export function useAsset(url?: string): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    if (url) void assetBlob(url).then((u) => live && setSrc(u));
    return () => {
      live = false;
    };
  }, [url]);
  return src;
}

export const devRemove = (id: string) =>
  send(fill(PATH_PLUGIN_DEV, id), DELETE);

/** 已装或已启用 (无 Agent 的插件没有安装记录, 靠 enabled 算) */
export const mine = (p: PluginItem) => Boolean(p.installed || p.enabled);
/** 管理员放行了比已装更新的版本 */
export const outdated = (p: PluginItem) =>
  Boolean(
    p.installed && p.allowed && p.installed.version !== p.allowed.version,
  );
/** 市场版本比放行的新, 管理员可以放行新版 */
export const pending = (p: PluginItem) =>
  !p.allowed || p.allowed.version !== p.version;
