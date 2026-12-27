import AREAS_FILE from "./release-areas.json";
import TOPICS_FILE from "./release-topics.json";

// 更新说明 (#787, 切点 web.update.notes): 每个 PR 正文的 "## 更新说明" 段 (notes-gate `tools/notes_check.py` 核), 每条
//   - [安卓: | Web: ][<功能区> | ]<一句话>
// 部署时 `tools/release_notes.py --web` 经 gh 读全部合入的 PR, 按合入日 (UTC+8) 一天一版写成 release-notes.json (ReleaseFile), 随 Web 静态资源发布;
// 两端读同一份 (#1150): 只给一端的条目带 side, parseReleaseFile 按读的那一端滤掉另一端的 (安卓 proto/ReleaseFile.kt 同规则)。
// 功能区只取 release-areas.json (门禁, 生成脚本与更新页共用一份, 顺序就是版内分组的顺序); 没写或认不出的归 "其他"
export const RELEASE_AREAS: readonly string[] = AREAS_FILE.areas;
export const RELEASE_AREA_OTHER: string = AREAS_FILE.other;
export const RELEASE_NOTES_URL = "/release-notes.json";
// 子类 (#1498): 部署脚本按 release-topics.json 算好写进 topic, 这里只取顺序; 没写 topic 的归 RELEASE_TOPIC_FALLBACK
export const RELEASE_TOPICS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(TOPICS_FILE.topics).map(([area, xs]) => [area, xs.map((x) => x.name)]),
);
export const RELEASE_TOPIC_FALLBACK: string = TOPICS_FILE.fallback;
// 亮点图只认 GitHub 图床 (#1498): 链接原样给浏览器 / App 直连, 服务端不存不转
const IMG_HOST = /^https:\/\/(raw\.githubusercontent\.com\/HengXin666\/hxoa-assets\/|github\.com\/user-attachments\/assets\/|user-images\.githubusercontent\.com\/)/;
const HREF_OK = /^(https:\/\/|#\/)/;
export const releaseImgOk = (s: unknown): s is string => typeof s === "string" && IMG_HOST.test(s);

// kind 取自 PR 标题的提交类型 (feat / fix / perf, 其余 other); merged 是合入时间 (ISO, +08:00)
export type ReleaseKind = "feat" | "fix" | "perf" | "other";
// side: 只给这一端 (PR 里 "安卓:" / "Web:" 开头的条目); 没有就是两端都给
export type ReleaseSide = "web" | "android";
// topic: 功能区下的子类 (#1498); img: 亮点图 (GitHub 图床); href: 亮点一键跳转 (站内 #/ 或 https)
export type ReleaseFileItem = { area: string; text: string; kind: ReleaseKind; pr: number; merged: string; side?: ReleaseSide; topic?: string; img?: string; href?: string };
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
  const item: ReleaseFileItem = { area, text: x.text.trim(), kind, pr: x.pr, merged: x.merged };
  if (typeof x.topic === "string" && RELEASE_TOPICS[area]?.includes(x.topic)) item.topic = x.topic;
  if (releaseImgOk(x.img)) item.img = x.img;
  if (typeof x.href === "string" && HREF_OK.test(x.href)) item.href = x.href;
  return item;
}

/** 读 release-notes.json: 只留给 side 这一端的条目, 认不出的版本与条目跳过, 功能区不在表里归 其他; 旧格式 (#796 的 { items }) 与坏文件当空。 */
export function parseReleaseFile(raw: unknown, side: ReleaseSide = "web"): ReleaseFile {
  if (!isObj(raw) || !Array.isArray(raw.versions)) return { versions: [] };
  const versions = raw.versions.flatMap((v): ReleaseFileVersion[] => {
    if (!isObj(v) || typeof v.version !== "string" || typeof v.day !== "string" || !Array.isArray(v.items)) return [];
    const seen = new Set<string>();
    // 同一版里同 PR 同功能区同一句只留一条 (#1498: 旧数据里有重复)
    const items = v.items.flatMap((x) => {
      const it = fileItem(x, side);
      if (!it) return [];
      const key = `${it.pr}\u0000${it.area}\u0000${it.text}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [it];
    });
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

// 大类 (#2076, 主人: 分清哪些是更新, 哪些是修改): 更新 = 新功能 (feat), 修改 = 改已有的 (优化 / 修复 / 改进); 页面用文字色分大类, 小标签分种类
export type ReleaseClass = "update" | "change";
export const RELEASE_CLASS_ORDER: readonly ReleaseClass[] = ["update", "change"];
export const releaseClassOf = (kind: ReleaseKind): ReleaseClass => (kind === "feat" ? "update" : "change");

export type ReleaseTally = { update: number; change: number };
export type ReleaseTopicGroup<T> = { topic: string; items: T[]; tally: ReleaseTally };
export type ReleaseAreaGroup<T> = { area: string; topics: ReleaseTopicGroup<T>[]; tally: ReleaseTally };

/** 条目按大类计数。 */
export function releaseTally(items: readonly { kind: ReleaseKind }[]): ReleaseTally {
  const t: ReleaseTally = { update: 0, change: 0 };
  for (const x of items) t[releaseClassOf(x.kind)]++;
  return t;
}

/**
 * 一版的树 (#1498 #2076, 切点 web.update.notes): 功能区 (release-areas.json 顺序) → 子类 (release-topics.json 顺序, 没有子类的归 综合 在最后)
 * → 条目: 先更新后修改, 同大类按 PR 号从小到大 (同号保持原顺序); 每层带 更新 / 修改 条数。
 */
export function releaseGrouped<T extends { area: string; topic?: string; kind: ReleaseKind; pr: number }>(items: readonly T[]): ReleaseAreaGroup<T>[] {
  const rankOf = (x: T) => RELEASE_CLASS_ORDER.indexOf(releaseClassOf(x.kind));
  return releaseByArea(items).map(({ area, items: xs }) => {
    const order = RELEASE_TOPICS[area] ?? [];
    const rank = (t: string) => (order.indexOf(t) < 0 ? order.length : order.indexOf(t));
    const topicOf = (x: T) => (x.topic && order.includes(x.topic) ? x.topic : RELEASE_TOPIC_FALLBACK);
    const topics = [...new Set(xs.map(topicOf))].sort((a, b) => rank(a) - rank(b));
    return {
      area,
      tally: releaseTally(xs),
      topics: topics.map((topic) => {
        const ts = xs.filter((x) => topicOf(x) === topic).sort((a, b) => rankOf(a) - rankOf(b) || a.pr - b.pr);
        return { topic, items: ts, tally: releaseTally(ts) };
      }),
    };
  });
}
