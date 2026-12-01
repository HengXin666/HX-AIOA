import { TERM_FONT_FAMILY, TERM_FONT_FILES, TERM_FONT_NAME, TERM_SCROLLBACK } from "./constants";

// 终端渲染引擎的接口: 页面只依赖它, 以后换 ghostty-web 只换 createEngine 的实现
export interface TermEngine {
  readonly cols: number;
  readonly rows: number;
  // 实际用上的渲染器: webgl 或 dom (WebGL 不可用 / 上下文丢失时退回)
  readonly renderer: "webgl" | "dom";
  write(data: Uint8Array | string): void;
  onData(fn: (data: string) => void): () => void;
  onResize(fn: (size: { cols: number; rows: number }) => void): () => void;
  fit(): void;
  focus(): void;
  setFontSize(px: number): void;
  refreshTheme(): void;
  find(query: string, back?: boolean): boolean;
  clearFind(): void;
  // 选中的文字与选区变化 (工作台终端 "带入输入框")
  selection(): string;
  onSelection(fn: () => void): () => void;
  dispose(): void;
}

let fontsReady: Promise<void> | null = null;
// 字体载完前建终端会按回退字体量格宽, 之后错位; 载完 (或超时) 再建, 晚到的由 onFontsLate 补一次重排
export function loadTermFonts(): Promise<void> {
  fontsReady ??= (async () => {
    const faces = [new FontFace(TERM_FONT_NAME, `url(${TERM_FONT_FILES.regular}) format("woff2")`, { weight: "400" }), new FontFace(TERM_FONT_NAME, `url(${TERM_FONT_FILES.bold}) format("woff2")`, { weight: "700" })];
    for (const f of faces) document.fonts.add(f);
    await Promise.all(faces.map((f) => f.load()));
  })().catch(() => undefined);
  return fontsReady;
}

// 从主题令牌取颜色 (令牌可能是 oklch, xterm 只认 rgb / hex: 画到 1 像素上读回来)
function tokenRgb(name: string): string {
  const el = document.createElement("span");
  el.style.color = `var(${name})`;
  document.body.append(el);
  const css = getComputedStyle(el).color;
  el.remove();
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return css;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}
const theme = () => ({ background: tokenRgb("--background"), foreground: tokenRgb("--foreground"), cursor: tokenRgb("--foreground"), selectionBackground: tokenRgb("--accent") });
const FONT_WAIT_MS = 3000;
const FONT_PROBE = "monospace";

// onLink: 点终端里的链接时先问它, 返回 true 表示已处理 (工作台把本机地址开在预览里), 否则新标签打开
export async function createEngine(el: HTMLElement, opts: { fontSize: number; onLink?: (uri: string) => boolean }): Promise<TermEngine> {
  const [{ Terminal }, { FitAddon }, { Unicode11Addon }, { WebLinksAddon }, { SearchAddon }, { ClipboardAddon }] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
    import("@xterm/addon-unicode11"),
    import("@xterm/addon-web-links"),
    import("@xterm/addon-search"),
    import("@xterm/addon-clipboard"),
    import("@xterm/xterm/css/xterm.css"),
    Promise.race([loadTermFonts(), new Promise((r) => setTimeout(r, FONT_WAIT_MS))]),
  ]);
  const term = new Terminal({ fontFamily: TERM_FONT_FAMILY, fontSize: opts.fontSize, cursorBlink: true, scrollback: TERM_SCROLLBACK, allowProposedApi: true, theme: theme() });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(new WebLinksAddon((_e, uri) => void (opts.onLink?.(uri) || window.open(uri, "_blank", "noopener"))));
  term.loadAddon(new ClipboardAddon());
  // 宽字符 (中文, emoji) 按 Unicode 11 算两格, 与 shell 的计算一致, 光标才不会错位
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  term.open(el);
  let renderer: "webgl" | "dom" = "dom";
  let webgl: { clearTextureAtlas: () => void; dispose: () => void } | null = null;
  try {
    const { WebglAddon } = await import("@xterm/addon-webgl");
    const addon = new WebglAddon();
    addon.onContextLoss(() => {
      addon.dispose();
      webgl = null;
      renderer = "dom";
    });
    term.loadAddon(addon);
    webgl = addon;
    renderer = "webgl";
  } catch {
    renderer = "dom";
  }
  // 字体晚到 (超时后才载完): 重设字体让 xterm 重新量格宽, 清字形缓存, 再按新格宽排
  // 只赋同一个值 xterm 不会重新量格宽 (字形用新字体, 格宽还是回退字体的, 字挤在一起, p10k 这类主题一输入就错位): 先换成别的再换回来
  const relayout = () => {
    term.options.fontFamily = FONT_PROBE;
    term.options.fontFamily = TERM_FONT_FAMILY;
    webgl?.clearTextureAtlas();
    fit.fit();
    term.refresh(0, term.rows - 1);
  };
  void loadTermFonts().then(relayout);
  fit.fit();
  const mo = new MutationObserver(() => (term.options.theme = theme()));
  for (const n of [document.documentElement, document.body]) mo.observe(n, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  return {
    get cols() {
      return term.cols;
    },
    get rows() {
      return term.rows;
    },
    get renderer() {
      return renderer;
    },
    write: (d) => term.write(d),
    onData: (fn) => {
      const a = term.onData(fn);
      const b = term.onBinary(fn);
      return () => (a.dispose(), b.dispose());
    },
    onResize: (fn) => {
      const d = term.onResize(fn);
      return () => d.dispose();
    },
    fit: () => {
      if (el.offsetParent) fit.fit();
    },
    selection: () => term.getSelection(),
    onSelection: (fn) => {
      const d = term.onSelectionChange(fn);
      return () => d.dispose();
    },
    focus: () => term.focus(),
    setFontSize: (px) => {
      term.options.fontSize = px;
      webgl?.clearTextureAtlas();
      fit.fit();
    },
    refreshTheme: () => (term.options.theme = theme()),
    find: (q, back) => (back ? search.findPrevious(q) : search.findNext(q)),
    clearFind: () => search.clearDecorations(),
    dispose: () => {
      mo.disconnect();
      term.dispose();
    },
  };
}
