import { FRAME_CH, FRAME_SANDBOX, type FrameTheme, type FrontendSlot, type HostMsg } from "@hx-aioa/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import themeCss from "../../theme.gen.css?raw";
import { link } from "../../core/link";
import { answerFrame, liveIo, PLUGIN_WEB, webCaps, type FrameIo } from "../../core/plugin-frontend";
import { KitError, KitLoading } from "../kit";

// 插件自带前端的宿主 (#2624, 切点 ui.plugin.bridge): 只给脚本的沙箱 iframe (不给 allow-same-origin, 读不到宿主令牌与存储);
// 只认这个 iframe 自己发来的消息, 每条经协议 parseFrameMsg + 切点放行再代办; 数据变了发 changed, 主题变了发 theme, 都不重载 iframe
const DATA_DEBOUNCE_MS = 600;
// 这么久没说 ready 就当前端坏了, 给重试
const READY_TIMEOUT_MS = 10_000;
// 主题令牌名取自生成的 theme.gen.css, 新令牌自动跟上; 值读根元素的计算值 (ThemeHost 写在根元素上)
const SEM_NAMES = [...new Set([...themeCss.matchAll(/(--sem-[\w-]+)\s*:/g)].map((m) => m[1]!))];

export function frameTheme(): FrameTheme {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const vars = Object.fromEntries(SEM_NAMES.map((n) => [n, css.getPropertyValue(n).trim()]).filter(([, v]) => v));
  return { mode: root.classList.contains("dark") ? "dark" : "light", vars };
}

export type FrameHostProps = {
  plugin: string;
  frontend: string;
  title: string;
  slot: FrontendSlot;
  src: string;
  ctx?: string;
  // 替换代办 (harness 的假桥); 不给用宿主真实的 api
  io?: FrameIo;
  caps?: string[];
  // 桥的接口前缀; 不给取构建时从清单算出的
  allow?: string[];
};

export function FrameHost({ plugin, frontend, title, slot, src, ctx, io, caps, allow: given }: FrameHostProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"wait" | "ready" | "dead">("wait");
  const [nonce, setNonce] = useState(0);
  const base = useMemo(() => io ?? liveIo(plugin), [io, plugin]);
  const allow = given ?? PLUGIN_WEB[plugin]?.allow ?? [];
  const lastTheme = useRef("");

  useEffect(() => {
    const win = () => ref.current?.contentWindow ?? null;
    // 不透明源的 iframe 只能用 "*" 投递; 收件方由 contentWindow 定, 内容只有本插件的数据
    const post = (m: HostMsg) => win()?.postMessage(m, "*");
    const sendTheme = (force: boolean) => {
      const theme = frameTheme();
      const key = JSON.stringify(theme);
      if (!force && key === lastTheme.current) return theme;
      lastTheme.current = key;
      if (!force) post({ ch: FRAME_CH, t: "theme", theme });
      return theme;
    };
    const ioNow: FrameIo = {
      ...base,
      ready: () => {
        setState("ready");
        post({ ch: FRAME_CH, t: "init", plugin, frontend, slot, ...(ctx ? { ctx } : {}), theme: sendTheme(true), caps: caps ?? webCaps() });
      },
    };
    const onMsg = (e: MessageEvent) => {
      if (!win() || e.source !== win()) return;
      void answerFrame(plugin, allow, e.data, ioNow).then((r) => r && post(r));
    };
    window.addEventListener("message", onMsg);
    let raf = 0;
    const ob = new MutationObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => void sendTheme(false));
    });
    ob.observe(document.documentElement, { attributes: true });
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = link.frames.on((f) => {
      if (f.t !== "pdata_sync" || f.plugin !== plugin) return;
      clearTimeout(t);
      t = setTimeout(() => post({ ch: FRAME_CH, t: "changed", at: Date.now() }), DATA_DEBOUNCE_MS);
    });
    const dead = setTimeout(() => setState((s) => (s === "wait" ? "dead" : s)), READY_TIMEOUT_MS);
    return () => {
      window.removeEventListener("message", onMsg);
      ob.disconnect();
      cancelAnimationFrame(raf);
      off();
      clearTimeout(t);
      clearTimeout(dead);
    };
  }, [plugin, frontend, slot, ctx, base, caps, allow.join(","), nonce]);

  if (state === "dead")
    return (
      <KitError
        title={`${title}没有响应`}
        reason="插件前端没能启动"
        onRetry={() => {
          setState("wait");
          setNonce((n) => n + 1);
        }}
      />
    );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {state === "wait" && (
        <div className="absolute inset-0">
          <KitLoading />
        </div>
      )}
      <iframe
        key={nonce}
        ref={ref}
        title={title}
        src={src}
        sandbox={FRAME_SANDBOX}
        referrerPolicy="no-referrer"
        data-point="ui.plugin.frontend"
        className={`min-h-0 w-full flex-1 border-0 bg-transparent transition-opacity duration-200 motion-reduce:transition-none ${state === "ready" ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}
