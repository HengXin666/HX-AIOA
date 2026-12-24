import { VERSION_URL } from "./constants";
import { Emitter } from "./emitter";

// 部署后已打开的旧页面 (#760): 启动, 长连接断开后重连 (部署会断一次), 可见时定时, 回到前台时核对版本;
// 发现新版后在不打扰的时刻 (切点 web.update.gate) 自己换: 草稿逐字存本机, 路由在 hash, 消息靠长连接 since 补拉, 重载不丢
// 刷新前隔离上一次部署: 清掉 CacheStorage, 让 Service Worker 重新拉取, 再绕过 HTTP 缓存重载入口
/** 发现新版时发出; true = 空闲时会自动换, false = 同一版本自动换过仍没生效, 只能手动刷新。 */
export const newVersion = new Emitter<boolean>();
const CHECK_GAP_MS = 300_000;
const POLL_MS = 600_000;
const GATE_TICK_MS = 5_000;
export const IDLE_MS = 45_000;
const BUILD_PARAM = "v";
const TRIED_KEY = "aioa.update.tried";
const CHUNK_KEY = "aioa.update.chunk";
let checked = 0;
let target = "";
let lastInput = Date.now();
let gate: ReturnType<typeof setTimeout> | undefined;
let busy: () => boolean = () => false;
let state: boolean | null = null;

/** 已发现的新版 (null = 没有); 顶部条可能比发现晚挂载, 先读它再订阅。 */
export const updateState = (): boolean | null => state;

export type GateInput = { hidden: boolean; idleMs: number; editing: boolean; dialog: boolean; pending: boolean; tried: boolean };
export type GateResult = "now" | "wait" | "manual";

/** web.update.gate 的 core: 实现。发件箱里有没发完的 (只在内存) 不换; 后台马上换; 前台要空闲, 不在输入, 没有弹窗。 */
export function updateGate(s: GateInput): GateResult {
  if (s.tried) return "manual";
  if (s.pending) return "wait";
  if (s.hidden) return "now";
  if (s.editing || s.dialog) return "wait";
  return s.idleMs >= IDLE_MS ? "now" : "wait";
}

async function check(): Promise<void> {
  checked = Date.now();
  const res = await fetch(VERSION_URL, { cache: "no-store" }).catch(() => null);
  const v = (await res?.json().catch(() => null)) as { sha?: string } | null;
  if (v?.sha && v.sha !== __WEB_BUILD__.sha) found(v.sha);
}

function found(sha: string): void {
  if (target === sha) return;
  target = sha;
  const auto = sessionStorage.getItem(TRIED_KEY) !== sha;
  state = auto;
  newVersion.emit(auto);
  if (auto) tick();
}

function editing(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
}

function tick(): void {
  clearTimeout(gate);
  const r = updateGate({
    hidden: document.visibilityState === "hidden",
    idleMs: Date.now() - lastInput,
    editing: editing(),
    dialog: document.querySelector('[role="dialog"],[role="alertdialog"]') !== null,
    pending: busy(),
    tried: sessionStorage.getItem(TRIED_KEY) === target,
  });
  if (r === "wait") gate = setTimeout(tick, GATE_TICK_MS);
  if (r !== "now") return;
  sessionStorage.setItem(TRIED_KEY, target);
  void reloadFresh();
}

/** 清掉旧部署留下的一切缓存后重载; 地址带上时间戳, 入口 HTML 一定从服务端重新拿。 */
export async function reloadFresh(): Promise<void> {
  if ("caches" in window) {
    const keys = await caches.keys().catch(() => [] as string[]);
    await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
  }
  if ("serviceWorker" in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
    await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
  }
  const url = new URL(location.href);
  url.searchParams.set(BUILD_PARAM, String(Date.now()));
  location.replace(url.href);
}

export function watchVersion(): void {
  if (import.meta.env.DEV) return;
  // 上次刷新带的时间戳只用一次, 去掉免得被收藏或分享
  const url = new URL(location.href);
  if (url.searchParams.has(BUILD_PARAM)) {
    url.searchParams.delete(BUILD_PARAM);
    history.replaceState(history.state, "", url.href);
  }
  // 懒加载块取不到 (部署删了旧块, 拿到 401/404) 说明本页已是旧版: 不吞错 (吞了 lazy 拿到 undefined 整页黑屏, #1289), 同一版本只自动重载一次, 再失败交给栏的错误边界
  window.addEventListener("vite:preloadError", () => {
    if (sessionStorage.getItem(CHUNK_KEY) === __WEB_BUILD__.sha) return;
    sessionStorage.setItem(CHUNK_KEY, __WEB_BUILD__.sha);
    void reloadFresh();
  });
  for (const ev of ["keydown", "pointerdown", "wheel", "touchstart"]) {
    window.addEventListener(ev, () => (lastInput = Date.now()), { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && target) return tick();
    if (document.visibilityState === "visible" && Date.now() - checked > CHECK_GAP_MS) void check();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") void check();
  }, POLL_MS);
  // 动态引入: 本文件在入口最早跑, 也给 version.check.ts 在 node 里只测 updateGate
  void import("./chats").then(({ chats }) => (busy = () => chats.outbox.busy()));
  void import("./link").then(({ link }) => {
    let was = link.state;
    link.states.on((s) => {
      if (s === "online" && was !== "online" && checked) void check();
      was = s;
    });
  });
  void check();
}
