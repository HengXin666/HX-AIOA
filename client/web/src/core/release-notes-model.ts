import { releaseClassOf, type ReleaseClass, type ReleaseFile, type ReleaseKind } from "@hx-aioa/protocol";

// 更新说明 (#787, 切点 web.update.notes): 数据是部署时 tools/release_notes.py 读合入 PR 正文的 "## 更新说明" 段生成的 /release-notes.json
// (协议 ReleaseFile: 合入日 (UTC+8) 一天一版, 版本号是日期, 每条带功能区, 种类, PR 号与合入时间)。本文件只放纯逻辑: 转成页面用的形状, 什么时候弹, 哪些标 新

// area: 功能区 (协议 RELEASE_AREAS); topic: 子类 (#1498); text: 一句 "哪个功能 改了什么"; at: 合入时间 (ms); img / href: 亮点的图 (GitHub 图床) 与跳转
export type ReleaseItem = { area: string; topic?: string; text: string; kind: ReleaseKind; pr: number; at: number; img?: string; href?: string };
// version: 日期版本号 (2026.12.19); day: YYYY-MM-DD (UTC+8); at: 这一版最晚合入的时间 (ms)
export type ReleaseNote = { version: string; day: string; at: number; items: ReleaseItem[] };
export type ReleaseNotes = { notes: ReleaseNote[] };
// 已看到的 (存本机): at 是看过的最晚合入时间, prev 是再上一次 (更新页据此标 新)
export type ReleaseSeen = { at: number; prev?: number };

// 小标签写种类, 文字色写大类 (#2076): 更新 = 新增, 修改 = 优化 / 修复 / 改进
export const RELEASE_KIND_LABEL: Record<ReleaseKind, string> = { feat: "新增", fix: "修复", perf: "优化", other: "改进" };
export const RELEASE_CLASS_LABEL: Record<ReleaseClass, string> = { update: "更新", change: "修改" };

/** 每条更新的 PR 号点开去哪 (#918): 本仓库的 GitHub PR 页。 */
export const releasePrUrl = (pr: number): string => `https://github.com/HengXin666/HX-AIOA/pull/${pr}`;

/** release-notes.json -> 页面用的版本 (新到旧); 合入时间认不出的条目跳过。 */
export function releaseNotes(file: ReleaseFile): ReleaseNotes {
  const notes = file.versions.flatMap((v): ReleaseNote[] => {
    const items = v.items.flatMap((x) => {
      const at = Date.parse(x.merged);
      if (!Number.isFinite(at)) return [];
      const it: ReleaseItem = { area: x.area, text: x.text, kind: x.kind, pr: x.pr, at };
      if (x.topic) it.topic = x.topic;
      if (x.img) it.img = x.img;
      if (x.href) it.href = x.href;
      return [it];
    });
    return items.length ? [{ version: v.version, day: v.day, at: Math.max(...items.map((x) => x.at)), items }] : [];
  });
  return { notes: notes.sort((a, b) => b.at - a.at) };
}

/** 是不是亮点 (#1498): 有图或有跳转。 */
export const isHighlight = (x: ReleaseItem): boolean => !!(x.img || x.href);

// 更新页筛选 (#1498 #2076): 大类 (更新 / 修改, null 为全部), 功能区 (null 为全部), 只看亮点
export type ReleaseFilter = { cls: ReleaseClass | null; area: string | null; star: boolean };
export const NO_FILTER: ReleaseFilter = { cls: null, area: null, star: false };

const pass = (f: ReleaseFilter, x: ReleaseItem): boolean => (!f.cls || releaseClassOf(x.kind) === f.cls) && (!f.area || x.area === f.area) && (!f.star || isHighlight(x));

/** 筛过的版本 (只留命中的条目, 空版本去掉)。 */
export function filterNotes(notes: readonly ReleaseNote[], f: ReleaseFilter): ReleaseNote[] {
  return notes.flatMap((n) => {
    const items = n.items.filter((x) => pass(f, x));
    return items.length ? [{ ...n, items }] : [];
  });
}

/** 筛选标签上的条数: 每个大类与功能区在 "另外两项筛选" 下各有几条 (选了大类时功能区按它算, 反之亦然)。 */
export function filterCounts(notes: readonly ReleaseNote[], f: ReleaseFilter): { cls: Map<ReleaseClass, number>; area: Map<string, number>; star: number; all: number } {
  const cls = new Map<ReleaseClass, number>();
  const area = new Map<string, number>();
  let star = 0;
  let all = 0;
  for (const x of notes.flatMap((n) => n.items)) {
    const c = releaseClassOf(x.kind);
    if (pass({ ...f, cls: null }, x)) cls.set(c, (cls.get(c) ?? 0) + 1);
    if (pass({ ...f, area: null }, x)) area.set(x.area, (area.get(x.area) ?? 0) + 1);
    if (pass({ ...f, star: false }, x) && isHighlight(x)) star++;
    if (pass({ ...f, cls: null }, x)) all++;
  }
  return { cls, area, star, all };
}

/** 最晚合入的时间 (没有数据为 0)。 */
export const latestAt = (data: ReleaseNotes): number => data.notes[0]?.at ?? 0;

/** 某个时间之后合入的, 仍按版本分块 (只留这些条目)。 */
function after(data: ReleaseNotes, at: number, upTo = Infinity): ReleaseNote[] {
  return data.notes.flatMap((n) => {
    const items = n.items.filter((x) => x.at > at && x.at <= upTo);
    return items.length ? [{ ...n, items }] : [];
  });
}

/**
 * web.update.notes 的 core: 实现。打开时要弹的更新说明: 从没记过 (第一次用) 不弹; 上次看到之后有新合入的就弹这些 (可跨几版, 每版一块);
 * 之后只有用户看不到的改动 (没写更新说明的 PR 不进数据) 不弹。
 */
export function notesDue(data: ReleaseNotes, seen: ReleaseSeen | null): ReleaseNote[] {
  return seen ? after(data, seen.at) : [];
}

/** 更新页标 新: 还没看过的那批; 都看过了就是上一次看到的那批 (prev 到 at 之间)。 */
export function freshPrs(data: ReleaseNotes, seen: ReleaseSeen | null): Set<number> {
  if (!seen) return new Set();
  const due = notesDue(data, seen);
  const batch = due.length ? due : seen.prev !== undefined ? after(data, seen.prev, seen.at) : [];
  return new Set(batch.flatMap((n) => n.items.map((x) => x.pr)));
}

/** 看过后记下: 有更晚的才往前挪, prev 留上一次的。 */
export function markSeen(seen: ReleaseSeen | null, at: number): ReleaseSeen {
  if (!seen) return { at };
  return at > seen.at ? { at, prev: seen.at } : seen;
}

/** 从 #796 的弹窗 (本机记的是看过的最大 PR 号) 搬过来: 那个号及以前的都算看过, 免得老用户再弹一遍。 */
export function seenFromLegacy(data: ReleaseNotes, pr: number): ReleaseSeen | null {
  if (!Number.isFinite(pr) || pr <= 0) return null;
  const ats = data.notes.flatMap((n) => n.items.filter((x) => x.pr <= pr).map((x) => x.at));
  return { at: ats.length ? Math.max(...ats) : 0 };
}
