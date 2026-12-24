import AREAS_FILE from "./release-areas.json";

// 更新说明 (#787, 切点 web.update.notes): 每个 PR 正文的 "## 更新说明" 段 (notes-gate `tools/notes_check.py` 核), 每条
//   - [安卓: | Web: ][<功能区> | ]<一句话>
// 部署时 `tools/release_notes.py --web` 经 gh 读全部合入的 PR, 按合入日 (UTC+8) 一天一版写成 release-notes.json (ReleaseFile), 随 Web 静态资源发布;
// 两端读同一份 (#1150): 只给一端的条目带 side, parseReleaseFile 按读的那一端滤掉另一端的 (安卓 proto/ReleaseFile.kt 同规则)。
// 功能区只取 release-areas.json (门禁, 生成脚本与更新页共用一份, 顺序就是版内分组的顺序); 没写或认不出的归 "其他"
export const RELEASE_AREAS: readonly string[] = AREAS_FILE.areas;
export const RELEASE_AREA_OTHER: string = AREAS_FILE.other;
export const RELEASE_NOTES_URL = "/release-notes.json";

// kind 取自 PR 标题的提交类型 (feat / fix / perf, 其余 other); merged 是合入时间 (ISO, +08:00)
export type ReleaseKind = "feat" | "fix" | "perf" | "other";
// side: 只给这一端 (PR 里 "安卓:" / "Web:" 开头的条目); 没有就是两端都给
export type ReleaseSide = "web" | "android";
export type ReleaseFileItem = { area: string; text: string; kind: ReleaseKind; pr: number; merged: string; side?: ReleaseSide };
// version: 日期版本号 (2026.12.19); day: 合入日 YYYY-MM-DD (UTC+8)
export type ReleaseFileVersion = { version: string; day: string; items: ReleaseFileItem[] };
export type ReleaseFile = { versions: ReleaseFileVersion[] };

const KINDS: readonly ReleaseKind[] = ["feat", "fix", "perf", "other"];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";

function fileItem(x: unknown, side: ReleaseSide): ReleaseFileItem | null {
  if (!isObj(x) || typeof x.text !== "string" || !x.text.trim() || typeof x.pr !== "number" || typeof x.merged !== "string") return null;
  if ((x.side === "web" || x.side === "android") && x.side !== side) return null;
  const area = typeof x.area === "string" && RELEASE_AREAS.includes(x.area) ? x.area : RELEASE_AREA_OTHER;
  const kind = KINDS.includes(x.kind as ReleaseKind) ? (x.kind as ReleaseKind) : "other";
  return { area, text: x.text.trim(), kind, pr: x.pr, merged: x.merged };
}

/** 读 release-notes.json: 只留给 side 这一端的条目, 认不出的版本与条目跳过, 功能区不在表里归 其他; 旧格式 (#796 的 { items }) 与坏文件当空。 */
export function parseReleaseFile(raw: unknown, side: ReleaseSide = "web"): ReleaseFile {
  if (!isObj(raw) || !Array.isArray(raw.versions)) return { versions: [] };
  const versions = raw.versions.flatMap((v): ReleaseFileVersion[] => {
    if (!isObj(v) || typeof v.version !== "string" || typeof v.day !== "string" || !Array.isArray(v.items)) return [];
    const items = v.items.flatMap((x) => fileItem(x, side) ?? []);
    return items.length ? [{ version: v.version, day: v.day, items }] : [];
  });
  return { versions };
}

/** 按功能区分组 (release-areas.json 的顺序, 其他在最后), 组内保持原顺序。 */
export function releaseByArea<T extends { area: string }>(items: readonly T[]): { area: string; items: T[] }[] {
  const order = (a: string) => (RELEASE_AREAS.indexOf(a) < 0 ? RELEASE_AREAS.length : RELEASE_AREAS.indexOf(a));
  const areas = [...new Set(items.map((x) => x.area))].sort((a, b) => order(a) - order(b));
  return areas.map((area) => ({ area, items: items.filter((x) => x.area === area) }));
}
