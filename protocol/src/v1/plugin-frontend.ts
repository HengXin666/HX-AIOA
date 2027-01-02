// 插件自带前端 (#2624, Refs #2617): 插件在 contributes.frontends 声明一个网页入口, 宿主在整页插槽里用沙箱 iframe 画它,
// 只经这里的桥给数据, 动作, 主题, 导航与提示。主人原话 (2027-01-02): "他没有自定义的 UI 吗? 为什么总是要用我们这边的 UI? 他自己不能自带吗?"
// 设计见 docs/design/plugin-frontend.md; 两个切点 ui.plugin.frontend / ui.plugin.bridge 的 core: 是这里的纯函数
import { isInAppHref } from "./plugin-view";
import { PERM_WEBVIEW } from "./plugin-v2";

export const PLUGIN_FRONTENDS_POINT = "frontends";
export const FRONTEND_SLOTS = ["app.page", "space.page"] as const;
export type FrontendSlot = (typeof FRONTEND_SLOTS)[number];
/** 清单 contributes.frontends[] 一项。entry 是插件目录内相对路径 (只许 web/ 下的 .html); fallback 是同插件 contributes.views 里的界面 id。 */
export type FrontendDecl = { id: string; title: string; slot: FrontendSlot; entry: string; fallback: string };
export const isFrontendSlot = (v: unknown): v is FrontendSlot => (FRONTEND_SLOTS as readonly unknown[]).includes(v);

// 构建产物地址: /plugin-web/<插件 id>/<版本>/<entry 去掉 web/>; 带版本即不可变, 长缓存
export const PLUGIN_WEB_ROOT = "/plugin-web";
const WEB_DIR = "web/";
export const FRONTEND_ENTRY_RE = /^web\/(?:[\w-]+\/)*[\w-]+\.html$/;
export const frontendSrc = (plugin: string, version: string, entry: string): string =>
  `${PLUGIN_WEB_ROOT}/${encodeURIComponent(plugin)}/${encodeURIComponent(version)}/${entry.slice(WEB_DIR.length)}`;
// iframe 只给脚本, 不给 allow-same-origin: 同源就能读宿主的令牌与 IndexedDB
export const FRAME_SANDBOX = "allow-scripts";

export const FRAME_CH = "aioa.frame/1";
type Ch = { ch: typeof FRAME_CH };
/** 主题: 宿主根元素上全部 --sem-* 计算值 + 插件强调色 + 明暗。 */
export type FrameTheme = { mode: "light" | "dark"; vars: Record<string, string> };
/** 宿主 → 前端。changed 转发本插件 pdata_sync, 前端自己局部重取。 */
export type HostMsg =
  | (Ch & { t: "init"; plugin: string; frontend: string; slot: FrontendSlot; ctx?: string; theme: FrameTheme; caps: string[] })
  | (Ch & { t: "theme"; theme: FrameTheme })
  | (Ch & { t: "changed"; at: number })
  | (Ch & { t: "reply"; id: number; ok: true; data: unknown })
  | (Ch & { t: "reply"; id: number; ok: false; error: string; status?: number });
export const FRAME_METHODS = ["GET", "POST", "PUT", "DELETE"] as const;
export type FrameMethod = (typeof FRAME_METHODS)[number];
export const FRAME_TOASTS = ["ok", "error", "info"] as const;
export type FrameToast = (typeof FRAME_TOASTS)[number];
/** 前端 → 宿主。call 的 path 必须在本插件 api 前缀下 (ui.plugin.bridge); act 调本插件界面动作, 回 ViewReply; nav 只许站内 hash。 */
export type FrameMsg =
  | (Ch & { t: "ready" })
  | (Ch & { t: "call"; id: number; method: FrameMethod; path: string; query?: Record<string, string>; body?: unknown })
  | (Ch & { t: "act"; id: number; view: string; action: string; args?: unknown })
  | (Ch & { t: "nav"; href: string })
  | (Ch & { t: "toast"; kind: FrameToast; text: string });

// 边界上限: iframe 里是插件代码, 什么都可能发来
const MAX_ID = 2 ** 31 - 1;
const MAX_PATH = 512;
const MAX_QUERY = 32;
const MAX_NAME = 96;
const MAX_TEXT = 500;
const NAME_RE = /^[\w.:-]+$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= MAX_ID;
const isName = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_NAME && NAME_RE.test(v);
const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

function queryOf(v: unknown): Record<string, string> | null | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) return null;
  const e = Object.entries(v);
  if (e.length > MAX_QUERY || !e.every(([k, x]) => isStr(k, MAX_NAME) && typeof x === "string" && x.length <= MAX_PATH)) return null;
  return Object.fromEntries(e) as Record<string, string>;
}

/** 边界解析: 不认识或超限的一律 null (宿主丢掉, 不回话)。只抄出认识的字段, 多余字段不带进宿主。 */
export function parseFrameMsg(raw: unknown): FrameMsg | null {
  if (!isObj(raw) || raw.ch !== FRAME_CH) return null;
  const ch = FRAME_CH;
  switch (raw.t) {
    case "ready":
      return { ch, t: "ready" };
    case "call": {
      if (!isId(raw.id) || !(FRAME_METHODS as readonly unknown[]).includes(raw.method) || !isStr(raw.path, MAX_PATH)) return null;
      const query = queryOf(raw.query);
      if (query === null) return null;
      return { ch, t: "call", id: raw.id, method: raw.method as FrameMethod, path: raw.path, ...(query ? { query } : {}), ...(raw.body !== undefined ? { body: raw.body } : {}) };
    }
    case "act":
      if (!isId(raw.id) || !isName(raw.view) || !isName(raw.action)) return null;
      return { ch, t: "act", id: raw.id, view: raw.view, action: raw.action, ...(raw.args !== undefined ? { args: raw.args } : {}) };
    case "nav":
      return isStr(raw.href, MAX_PATH) ? { ch, t: "nav", href: raw.href } : null;
    case "toast":
      return (FRAME_TOASTS as readonly unknown[]).includes(raw.kind) && isStr(raw.text, MAX_TEXT) ? { ch, t: "toast", kind: raw.kind as FrameToast, text: raw.text } : null;
    default:
      return null;
  }
}

/** 清单一项 frontends 的形状 (跨字段的 fallback 与权限在 plugin-v2.ts 查); 返回错误文字或 null。 */
export function frontendDeclError(c: Record<string, unknown>): string | null {
  if (typeof c.title !== "string" || !c.title.trim()) return "要写 title";
  if (!isFrontendSlot(c.slot)) return `slot 只能是 ${FRONTEND_SLOTS.join(" / ")}`;
  if (typeof c.entry !== "string" || !FRONTEND_ENTRY_RE.test(c.entry)) return "entry 只能是插件目录里 web/ 下的 .html";
  if (typeof c.fallback !== "string" || !c.fallback) return "要写 fallback (本插件 contributes.views 里的界面 id, 不支持自带前端的端画它)";
  return null;
}

const NET_PREFIX = "net:";
const SAFE_HOST = /^[a-z0-9.*-]+$/;
/** 前端页的 CSP: 只许本站脚本与样式, 不许任何外连 (数据只经桥); 图片按清单 net: 权限放行。sandbox 让直接打开这个地址也是沙箱。 */
export function frontendCsp(perms: readonly string[]): string {
  const img = perms.filter((p) => p.startsWith(NET_PREFIX) && SAFE_HOST.test(p.slice(NET_PREFIX.length))).map((p) => `https://${p.slice(NET_PREFIX.length)}`);
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    ["img-src 'self' data: blob:", ...img].join(" "),
    "connect-src 'none'",
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `sandbox ${FRAME_SANDBOX}`,
  ].join("; ");
}

// 至少到 /api/v1/<名字>/, 公共前缀更短 (动作跨了别的接口) 就一个也不放行, 免得放行整个宿主 API
const MIN_PREFIX_SEGS = 3;
/** 桥的放行前缀: 清单 contributes.actions[].call.path 按段取公共前缀 (以 / 结尾); 不写死插件名。 */
export function frontendAllow(paths: readonly string[]): string[] {
  const dirs = paths.filter((p) => p.startsWith("/")).map((p) => p.split("/").slice(1, -1));
  if (!dirs.length) return [];
  let common = dirs[0]!;
  for (const d of dirs.slice(1)) {
    let i = 0;
    while (i < common.length && i < d.length && common[i] === d[i]) i++;
    common = common.slice(0, i);
  }
  return common.length >= MIN_PREFIX_SEGS && common.every((s) => s && !s.includes("{")) ? [`/${common.join("/")}/`] : [];
}

// ---- 切点 ui.plugin.frontend: 整页插槽画自带前端还是声明式界面 ----
/** version / perms 是宿主随部署构建出的前端包信息 (构建号里带的清单); 没有包 (没构建, 三方源) 就不画 frame。 */
export type FrontendIn = { plugin: string; decl: FrontendDecl | null; slot: string; ctx?: string; caps: string[]; version?: string; perms?: string[] };
/** views 的 view 为空串 = 宿主原来的界面。 */
export type FrontendOut = { kind: "frame"; src: string; sandbox: typeof FRAME_SANDBOX; csp: string } | { kind: "views"; view: string };

/** core:plugin-frontend: 声明了, 端支持 ui.webview, 这次部署带了它的包 → frame; 否则回落 fallback。 */
export function pluginFrontend(i: FrontendIn): FrontendOut {
  const d = i.decl;
  if (d && d.slot === i.slot && i.caps.includes(PERM_WEBVIEW) && i.version) return { kind: "frame", src: frontendSrc(i.plugin, i.version, d.entry), sandbox: FRAME_SANDBOX, csp: frontendCsp(i.perms ?? []) };
  return { kind: "views", view: d?.fallback ?? "" };
}

// ---- 切点 ui.plugin.bridge: iframe 发来的每条消息放不放行 ----
export type BridgeIn = { plugin: string; allow: string[]; msg: FrameMsg };
export type BridgeOut = { ok: true; msg: FrameMsg } | { ok: false; error: string };
// 路径里不许 .. 与编码, 查询串与锚点要走 query 字段
const BAD_PATH = /\.\.|[?#\\%]|\/\//;

/** core:plugin-bridge: call 只许本插件 api 前缀, act 只许本插件的界面, nav 只许站内; 其余放行。 */
export function pluginBridge(i: BridgeIn): BridgeOut {
  const m = i.msg;
  if (m.t === "call" && (BAD_PATH.test(m.path) || !i.allow.some((p) => m.path.startsWith(p)))) return { ok: false, error: `不在本插件接口范围: ${m.path}` };
  if (m.t === "act" && !m.view.startsWith(`${i.plugin}.`)) return { ok: false, error: `不是本插件的界面: ${m.view}` };
  if (m.t === "nav" && !isInAppHref(m.href)) return { ok: false, error: "只能跳站内地址" };
  return { ok: true, msg: m };
}
