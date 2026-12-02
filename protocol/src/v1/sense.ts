import { API_V1 } from "./constants";

/**
 * 手机感知 (#223): 插件在清单声明权限 device.location (高危, 放行时单独确认), 用 ctx.sense 告诉手机盯哪些地点;
 * 安卓在用户单独允许后注册地理围栏 (系统托管, 不常驻定位), 进出时读一次定位与气压, 调插件界面动作 call 上报。
 */
export const PERM_LOCATION = "device.location";
// GET: 本账号启用且声明了权限的插件要盯的地点; 内容变了推 sense_sync
export const PATH_SENSE = `${API_V1}/sense`;
// 坐标一律 WGS-84 (手机 GPS 原始坐标); 国内地图与线网多是 GCJ-02, 插件自己换算
export type SenseFence = { id: string; lat: number; lon: number; r: number };
// view / call: 上报调的插件界面动作, args 是 SenseArgs
export type SenseSpec = { fences: SenseFence[]; pressure?: boolean; view: string; call: string };
export type SenseItem = { plugin: string; name: string; spec: SenseSpec };
export type SenseList = { items: SenseItem[] };
export type SenseSyncFrame = { t: "sense_sync" };
// 一次上报: 进 (enter) 或出某个地点; 定位与气压 (百帕) 读不到就不带
export type SenseArgs = { fence: string; enter: boolean; ts: number; lat?: number; lon?: number; acc?: number; hpa?: number };

export const MAX_FENCES = 20;
export const MIN_FENCE_R = 100;
export const MAX_FENCE_R = 2_000;
const ID_RE = /^[\w.-]{1,64}$/;
const NAME_RE = /^[a-zA-Z][\w.-]{0,63}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

/** 校验 ctx.sense 给的要求; 合法返回 null。 */
export function checkSense(v: unknown): string | null {
  if (!isObj(v) || !Array.isArray(v.fences)) return "sense 要有 fences 数组";
  if (v.fences.length > MAX_FENCES) return `fences 最多 ${MAX_FENCES} 个`;
  const seen = new Set<string>();
  for (const f of v.fences) {
    if (!isObj(f) || typeof f.id !== "string" || !ID_RE.test(f.id) || seen.has(f.id)) return "每个地点要有不重复的 id (字母数字 _ . -)";
    seen.add(f.id);
    if (!num(f.lat, -90, 90) || !num(f.lon, -180, 180)) return `地点 ${f.id} 的经纬度不对`;
    if (!num(f.r, MIN_FENCE_R, MAX_FENCE_R)) return `地点 ${f.id} 的半径要在 ${MIN_FENCE_R} 到 ${MAX_FENCE_R} 米`;
  }
  if (v.pressure !== undefined && typeof v.pressure !== "boolean") return "pressure 要是布尔";
  if (typeof v.view !== "string" || !NAME_RE.test(v.view) || typeof v.call !== "string" || !NAME_RE.test(v.call)) return "要写上报调的 view 与 call";
  return null;
}
