import type { Route } from "./types";
import { Emitter } from "../core/emitter";

// 预览地址与能不能嵌: 探针直连的 http 根 + /pv/<凭证>/ + 路径
export function previewUrl(routeUrl: string, base: string, path: string): string {
  const p = path.trim().replace(/^\/+/, "");
  return `${routeUrl.replace(/\/+$/, "")}${base}${p}`;
}

const LOOPBACK = /^http:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i;

/** 嵌不进 iframe 的原因; 能嵌返回空 */
export function previewBlock(route: Route | null, pageProtocol: string): string {
  if (!route) return "还没连上主机";
  // https 页面里嵌 http 会被浏览器挡 (本机回环地址除外)
  if (pageProtocol === "https:" && route.url.startsWith("http:") && !LOOPBACK.test(route.url)) return "这条直连是 http, https 页面里嵌不进去; 在新标签打开 (或给探针配 https 穿透)";
  return "";
}

// 终端里点本机地址 (http://localhost:5173/x) -> 开在这个会话的预览里 (t3code 终端链接 "在预览打开")
const LOCAL_URL = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\])(?::(\d+))?(\/[^\s]*)?$/i;
const DEFAULT_PORT: Record<string, number> = { "http:": 80, "https:": 443 };

export function localTarget(uri: string): { port: number; path: string } | null {
  const m = LOCAL_URL.exec(uri.trim());
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : DEFAULT_PORT[uri.slice(0, uri.indexOf("//"))] ?? 0;
  return port ? { port, path: m[3] || "/" } : null;
}

export type PreviewReq = { sid: string; port: number; path: string };
export const previewReq = new Emitter<PreviewReq>();
// 预览页还没挂上时先记着, 挂上后取走
let pending: PreviewReq | null = null;
export function requestPreview(r: PreviewReq): void {
  pending = r;
  previewReq.emit(r);
}
export function takePreview(sid: string): PreviewReq | null {
  const r = pending?.sid === sid ? pending : null;
  if (r) pending = null;
  return r;
}
