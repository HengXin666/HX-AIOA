// 插件自带前端的宿主逻辑 (#2624, 设计 docs/design/plugin-frontend.md): 整页插槽经切点 ui.plugin.frontend 决定画 iframe 还是 views,
// iframe 的每条消息经 ui.plugin.bridge 放行后代办: call 走带登录的 api, act 走 plugin-view POST, nav 走站内, toast 走 kitToast。
// 前端包随部署构建 (vite.config.ts 的 plugin-web 步骤), 构建时从各插件清单算出版本, CSP 需要的 net: 权限与接口前缀, 经 __PLUGIN_WEB__ 带进来
import {
  CLIENT_CAPS,
  FRAME_CH,
  PLUGIN_FRONTENDS_POINT,
  QUERY_VIEW_FEATS,
  QUERY_VIEW_PATCH,
  VIEW_PATCH_ON,
  parseFrameMsg,
  pluginBridge,
  pluginFrontend,
  pluginViewPath,
  type FrameMsg,
  type FrontendDecl,
  type FrontendOut,
  type FrontendSlot,
  type HostMsg,
  type ViewReply,
} from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { kitCopy, kitToast } from "../ui/kit/feedback";
import { apiRaw, ApiError } from "./auth";
import { contrib } from "./plugin-ext";
import { usePluginRev } from "./plugins";
import { goTo } from "./pview";
import { toastKind, WEB_VF } from "./pview-fmt";
import { runUi } from "./ui-aop";

/** 这次部署带了前端包的插件: 版本, 清单 permissions (CSP 的图片域名), 桥的接口前缀; 都由构建从清单算出。 */
export type PluginWebInfo = { version: string; perms: string[]; allow: string[] };
export const PLUGIN_WEB: Record<string, PluginWebInfo> = typeof __PLUGIN_WEB__ === "undefined" ? {} : __PLUGIN_WEB__;

/** 本构建号上支持的客户端权限 (能力表 web.perms); 本地开发构建号是 0, 要 GITHUB_RUN_NUMBER 起 vite 才有。 */
export const webCaps = (build: number = __WEB_BUILD__.web): string[] =>
  Object.entries(CLIENT_CAPS.web.perms)
    .filter(([, since]) => since <= build)
    .map(([p]) => p);

/** 切点 ui.plugin.frontend (core: 协议 pluginFrontend)。 */
export function frontendOf(plugin: string, decl: FrontendDecl | null, slot: FrontendSlot, ctx?: string, caps: string[] = webCaps()): FrontendOut {
  const web = PLUGIN_WEB[plugin];
  return runUi("ui.plugin.frontend", { plugin, decl, slot, ...(ctx ? { ctx } : {}), caps, ...(web ? { version: web.version, perms: web.perms } : {}) }, pluginFrontend);
}

// 本账号生效的 frontends 贡献 (服务端已按放行, 启用与端过滤): 一次取, 插件变了重取; 整页插槽都读同一份
type Item = FrontendDecl & { plugin: string };
let pending: { rev: number; p: Promise<Item[]> } | null = null;
const load = (rev: number): Promise<Item[]> => {
  if (pending?.rev !== rev) pending = { rev, p: contrib(PLUGIN_FRONTENDS_POINT).then((v) => v as unknown as Item[], () => []) };
  return pending.p;
};

/** 某插件在某整页插槽的自带前端声明; ready 前调用方画骨架, 免得先闪一下原界面。 */
export function useFrontendDecl(plugin: string | undefined, slot: FrontendSlot): { ready: boolean; decl: FrontendDecl | null } {
  const [rev] = usePluginRev();
  const [st, set] = useState<{ ready: boolean; items: Item[] }>({ ready: false, items: [] });
  useEffect(() => {
    let live = true;
    void load(rev).then((items) => live && set({ ready: true, items }));
    return () => {
      live = false;
    };
  }, [rev]);
  const decl = plugin ? (st.items.find((d) => d.plugin === plugin && d.slot === slot) ?? null) : null;
  return { ready: st.ready, decl };
}

// ---- 桥 ----
type CallMsg = Extract<FrameMsg, { t: "call" }>;
type ActMsg = Extract<FrameMsg, { t: "act" }>;
/** 桥代办的四件事; harness 换成假数据, 宿主用 liveIo。 */
export type FrameIo = {
  call: (m: CallMsg) => Promise<unknown>;
  act: (m: ActMsg) => Promise<unknown>;
  nav: (href: string) => void;
  toast: (kind: Extract<FrameMsg, { t: "toast" }>["kind"], text: string) => void;
  // 前端说准备好了: 宿主回 init
  ready?: () => void;
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const reply = (id: number, r: { ok: true; data: unknown } | { ok: false; error: string; status?: number }): HostMsg => ({ ch: FRAME_CH, t: "reply", id, ...r }) as HostMsg;

/** 一条 iframe 消息: 边界解析 → 切点 ui.plugin.bridge → 代办; 要回话的 (call / act) 返回回话, 其余返回 null。 */
export async function answerFrame(plugin: string, allow: string[], raw: unknown, io: FrameIo): Promise<HostMsg | null> {
  const parsed = parseFrameMsg(raw);
  if (!parsed) return null;
  const v = runUi("ui.plugin.bridge", { plugin, allow, msg: parsed }, pluginBridge);
  const id = parsed.t === "call" || parsed.t === "act" ? parsed.id : 0;
  if (!v.ok) return id ? reply(id, { ok: false, error: v.error }) : null;
  const m = v.msg;
  try {
    if (m.t === "call") return reply(m.id, { ok: true, data: await io.call(m) });
    if (m.t === "act") return reply(m.id, { ok: true, data: await io.act(m) });
    if (m.t === "ready") io.ready?.();
    if (m.t === "nav") io.nav(m.href);
    if (m.t === "toast") io.toast(m.kind, m.text);
    return null;
  } catch (e) {
    return id ? reply(id, { ok: false, error: errText(e), ...(e instanceof ApiError && e.status ? { status: e.status } : {}) }) : null;
  }
}

const JSON_METHODS = new Set(["POST", "PUT"]);
const TOAST_OF = { ok: "success", error: "error", info: "info" } as const;

/** 宿主的真实代办: 带登录的 api (插件接口), plugin-view POST (界面动作, 回包的 toast / go / copy 照 PluginView 执行)。 */
export function liveIo(plugin: string): FrameIo {
  return {
    async call(m) {
      const q = m.query && Object.keys(m.query).length ? `?${new URLSearchParams(m.query)}` : "";
      const r = await apiRaw<unknown>(`${m.path}${q}`, { method: m.method, ...(JSON_METHODS.has(m.method) ? { body: JSON.stringify(m.body ?? {}) } : {}) });
      return r.data;
    },
    async act(m) {
      const q = new URLSearchParams({ [QUERY_VIEW_PATCH]: VIEW_PATCH_ON, [QUERY_VIEW_FEATS]: WEB_VF });
      const r = (await apiRaw<ViewReply>(`${pluginViewPath(plugin, m.view)}?${q}`, { method: "POST", body: JSON.stringify({ call: m.action, ...(m.args !== undefined ? { args: m.args } : {}) }) })).data;
      if (r?.copy) await kitCopy(r.copy);
      if (r?.toast) kitToast[toastKind(r)](r.toast);
      if (r?.go) goTo(r.go);
      return r;
    },
    nav: goTo,
    toast: (kind, text) => void kitToast[TOAST_OF[kind]](text),
  };
}
