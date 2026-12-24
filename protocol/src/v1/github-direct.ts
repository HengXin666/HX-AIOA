import { API_V1 } from "./constants";

// GitHub 直连 (#1354): 浏览器带总览只读令牌 (同 #1115) 直连 hxoad 的 /v1/github/*, 回应与 Hub 的 /api/v1/github/* 同形;
// hxoad 那边定时拉 GitHub 存本机, 打开页面不经 Worker / DO。hxoad 回 404 或连不上时浏览器读 Hub 的低频快照。
export const GITHUB_DIRECT_PREFIX = "/v1/github";
const HUB_PREFIX = `${API_V1}/github`;

// 直连能读的 Hub 路径 (只读 GET): 仓库列表, 仓库详情, 每日动态, 走势, 动态
export const GITHUB_DIRECT_READS = ["repos", "daily", "trend", "activity"] as const;

// hxoad 回 404 (还没有这组接口) 后多久不再试直连, 直接读快照
export const GITHUB_DIRECT_MISS_MS = 6 * 3_600_000;
// 直连单次请求超时, 超时就读快照
export const GITHUB_DIRECT_TIMEOUT_MS = 4_000;

/** Hub 路径换成 hxoad 路径; 不在直连范围的 (写操作, 额度, 历史, 分支) 返回 null, 照旧走 Hub。 */
export function githubDirectPath(hubPath: string): string | null {
  if (!hubPath.startsWith(`${HUB_PREFIX}/`)) return null;
  const rest = hubPath.slice(HUB_PREFIX.length);
  const seg = rest.slice(1).split(/[/?]/)[0] ?? "";
  if (!(GITHUB_DIRECT_READS as readonly string[]).includes(seg)) return null;
  // 仓库下的子资源 (如历史) 不直连, 只直连 repos 与 repos/{owner}/{name}
  if (seg === "repos" && rest.split("?")[0]!.split("/").length > 4) return null;
  return GITHUB_DIRECT_PREFIX + rest;
}
