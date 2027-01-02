// 插件自带前端的 SDK (#2624, 设计 docs/design/plugin-frontend.md): 插件 web/ 里 `import { connect } from "@hx-aioa/frame-sdk"`,
// 构建 (client/web/vite.config.ts 的 plugin-web 步骤) 把这个别名指到本文件。不依赖任何包: 协议只引类型, 运行时零依赖, 打进插件包只有几百字节。
// 数据只经宿主 (iframe 没有网络权限): call 调本插件接口, act 调本插件界面动作; 主题令牌自动写到 <html> 上, 用 var(--sem-*) 即可
import type { FRAME_CH, FrameMethod, FrameMsg, FrameTheme, FrameToast, HostMsg } from "@hx-aioa/protocol";

const CH: typeof FRAME_CH = "aioa.frame/1";
const DEFAULT_TIMEOUT_MS = 15_000;
// 宿主挂监听可能晚于脚本启动: 没收到 init 前隔一会儿再说一次 ready
const READY_EVERY_MS = 300;
const READY_TRIES = 30;

export type FrameInit = Extract<HostMsg, { t: "init" }>;
export type CallOpts = { query?: Record<string, string | number | boolean | undefined>; body?: unknown };
export class FrameError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export type FrameApi = {
  init: FrameInit;
  /** 调本插件自己的接口 (必须在它清单 actions 的接口前缀下, 宿主带登录代调)。 */
  call: <T = unknown>(method: FrameMethod, path: string, opts?: CallOpts) => Promise<T>;
  get: <T = unknown>(path: string, query?: CallOpts["query"]) => Promise<T>;
  post: <T = unknown>(path: string, body?: unknown) => Promise<T>;
  /** 调本插件界面动作 (views 里声明的 act), 回 ViewReply; 回包里的 toast / go 宿主照常执行。 */
  act: <T = unknown>(view: string, action: string, args?: unknown) => Promise<T>;
  /** 站内跳转, 只认 "#/..."。 */
  nav: (href: string) => void;
  toast: (kind: FrameToast, text: string) => void;
  /** 本插件数据变了 (宿主转发 pdata_sync): 只重取受影响的那块, 不要整页重载。返回取消函数。 */
  onChanged: (fn: (at: number) => void) => () => void;
  /** 宿主主题变了 (已自动写到 <html>); 要跟着换图表配色等时订阅。 */
  onTheme: (fn: (t: FrameTheme) => void) => () => void;
  theme: () => FrameTheme;
};

/** 把宿主主题写到根元素: --sem-* 变量, dark 类, data-mode 与 color-scheme。 */
export function applyTheme(t: FrameTheme, root: HTMLElement = document.documentElement): void {
  for (const [k, v] of Object.entries(t.vars)) if (k.startsWith("--")) root.style.setProperty(k, v);
  root.classList.toggle("dark", t.mode === "dark");
  root.dataset.mode = t.mode;
  root.style.colorScheme = t.mode;
}

const fromHost = (e: MessageEvent): HostMsg | null => {
  const d = e.data as { ch?: unknown; t?: unknown } | null;
  return e.source === window.parent && d && typeof d === "object" && d.ch === CH && typeof d.t === "string" ? (d as HostMsg) : null;
};

/** 连上宿主: 等 init (主题已写好) 后给出 API。opts.timeoutMs 是单个请求的超时。 */
export function connect(opts: { timeoutMs?: number } = {}): Promise<FrameApi> {
  const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const send = (m: FrameMsg) => window.parent.postMessage(m, "*");
  const waits = new Map<number, { ok: (v: unknown) => void; no: (e: FrameError) => void; timer: ReturnType<typeof setTimeout> }>();
  const changed = new Set<(at: number) => void>();
  const themed = new Set<(t: FrameTheme) => void>();
  let seq = 0;
  let theme: FrameTheme = { mode: "dark", vars: {} };

  const ask = <T>(build: (id: number) => FrameMsg): Promise<T> =>
    new Promise<T>((ok, no) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        waits.delete(id);
        no(new FrameError("宿主没有回应"));
      }, timeout);
      waits.set(id, { ok: ok as (v: unknown) => void, no, timer });
      send(build(id));
    });

  return new Promise<FrameApi>((resolve) => {
    let inited = false;
    window.addEventListener("message", (e) => {
      const m = fromHost(e);
      if (!m) return;
      if (m.t === "reply") {
        const w = waits.get(m.id);
        if (!w) return;
        waits.delete(m.id);
        clearTimeout(w.timer);
        return m.ok ? w.ok(m.data) : w.no(new FrameError(m.error, m.status));
      }
      if (m.t === "changed") return changed.forEach((f) => f(m.at));
      if (m.t === "theme") {
        theme = m.theme;
        applyTheme(theme);
        return themed.forEach((f) => f(theme));
      }
      if (m.t !== "init" || inited) return;
      inited = true;
      clearInterval(again);
      theme = m.theme;
      applyTheme(theme);
      const call = <T>(method: FrameMethod, path: string, o: CallOpts = {}) => {
        const query = o.query && Object.fromEntries(Object.entries(o.query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])));
        return ask<T>((id) => ({ ch: CH, t: "call", id, method, path, ...(query && Object.keys(query).length ? { query } : {}), ...(o.body !== undefined ? { body: o.body } : {}) }));
      };
      resolve({
        init: m,
        call,
        get: (path, query) => call("GET", path, { query }),
        post: (path, body) => call("POST", path, { body }),
        act: (view, action, args) => ask((id) => ({ ch: CH, t: "act", id, view, action, ...(args !== undefined ? { args } : {}) })),
        nav: (href) => send({ ch: CH, t: "nav", href }),
        toast: (kind, text) => send({ ch: CH, t: "toast", kind, text }),
        onChanged: (fn) => (changed.add(fn), () => void changed.delete(fn)),
        onTheme: (fn) => (themed.add(fn), () => void themed.delete(fn)),
        theme: () => theme,
      });
    });
    let tries = 0;
    const again = setInterval(() => {
      if (++tries >= READY_TRIES) clearInterval(again);
      send({ ch: CH, t: "ready" });
    }, READY_EVERY_MS);
    send({ ch: CH, t: "ready" });
  });
}
