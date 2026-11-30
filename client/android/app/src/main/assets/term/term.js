// 终端页: xterm.js 负责显示与键盘, 字节经 Bridge (App) 收发, 全部 base64
// 字体与 Web 端同款 (#206): JetBrainsMono Nerd Font Mono, 中文回退系统等宽 / 黑体; 宽字符按 Unicode 11 算两格
const FONT = "JetBrainsMono Nerd Font Mono";
const FAMILY = `'${FONT}', 'Noto Sans Mono CJK SC', 'Source Han Mono SC', 'Droid Sans Mono', monospace`;
const faces = [
  new FontFace(FONT, 'url("fonts/JetBrainsMonoNerdFontMono-Regular.woff2") format("woff2")', { weight: "400" }),
  new FontFace(FONT, 'url("fonts/JetBrainsMonoNerdFontMono-Bold.woff2") format("woff2")', { weight: "700" }),
];
const term = new Terminal({
  cursorBlink: true,
  fontSize: 13,
  fontFamily: FAMILY,
  scrollback: 5000,
  allowProposedApi: true,
  theme: { background: "#0d1117", foreground: "#c9d1d9", cursor: "#58a6ff" },
});
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
term.loadAddon(new Unicode11Addon.Unicode11Addon());
term.unicode.activeVersion = "11";
term.open(document.getElementById("t"));
fit.fit();
// 字体载完后重量格宽重排 (载完前按回退字体排, 会错位)
for (const f of faces) document.fonts.add(f);
Promise.all(faces.map((f) => f.load()))
  .then(() => {
    // 同一个值 xterm 不会重新量格宽, 先换成别的再换回来
    term.options.fontFamily = "monospace";
    term.options.fontFamily = FAMILY;
    fit.fit();
    term.refresh(0, term.rows - 1);
  })
  .catch(() => {});

const enc = new TextEncoder();
let ctrl = false;

function toB64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

// 软键盘的 Ctrl: 下一个字母变成控制字符 (Ctrl+C = 0x03)
term.onData((d) => {
  if (ctrl && d.length === 1) {
    const c = d.toUpperCase().charCodeAt(0);
    if (c >= 64 && c <= 95) d = String.fromCharCode(c - 64);
    ctrl = false;
    Bridge.ctrlUsed();
  }
  Bridge.input(toB64(enc.encode(d)));
});
term.onBinary((d) => Bridge.input(btoa(d)));
term.onResize(({ cols, rows }) => Bridge.resize(cols, rows));
window.addEventListener("resize", () => fit.fit());

function w(s) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  term.write(u);
}
function sys(text) {
  term.write("\r\n\x1b[90m" + text + "\x1b[0m\r\n");
}
function setCtrl(v) {
  ctrl = v;
}
function focusTerm() {
  term.focus();
}

Bridge.ready(term.cols, term.rows);
