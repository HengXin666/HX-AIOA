import type { ReleaseFile, ReleaseKind } from "@hx-aioa/protocol";

// 更新说明 (#787, 切点 web.update.notes): 数据是部署时 tools/release_notes.py 读合入 PR 正文的 "## 更新说明" 段生成的 /release-notes.json
// (协议 ReleaseFile: 合入日 (UTC+8) 一天一版, 版本号是日期, 每条带功能区, 种类, PR 号与合入时间)。本文件只放纯逻辑: 转成页面用的形状, 什么时候弹, 哪些标 新

// area: 功能区 (协议 RELEASE_AREAS); text: 一句 "哪个功能 改了什么"; at: 合入时间 (ms)
export type ReleaseItem = { area: string; text: string; kind: ReleaseKind; pr: number; at: number };
// version: 日期版本号 (2026.12.19); day: YYYY-MM-DD (UTC+8); at: 这一版最晚合入的时间 (ms)
export type ReleaseNote = { version: string; day: string; at: number; items: ReleaseItem[] };
export type ReleaseNotes = { notes: ReleaseNote[] };
// 已看到的 (存本机): at 是看过的最晚合入时间, prev 是再上一次 (更新页据此标 新)
export type ReleaseSeen = { at: number; prev?: number };

export const RELEASE_KIND_LABEL: Record<ReleaseKind, string> = { feat: "新功能", fix: "修复", perf: "优化", other: "改进" };

/** 每条更新的 PR 号点开去哪 (#918): 本仓库的 GitHub PR 页。 */
export const releasePrUrl = (pr: number): string => `https://github.com/HengXin666/HX-AIOA/pull/${pr}`;

/** release-notes.json -> 页面用的版本 (新到旧); 合入时间认不出的条目跳过。 */
export function releaseNotes(file: ReleaseFile): ReleaseNotes {
  const notes = file.versions.flatMap((v): ReleaseNote[] => {
    const items = v.items.flatMap((x) => {
      const at = Date.parse(x.merged);
      return Number.isFinite(at) ? [{ area: x.area, text: x.text, kind: x.kind, pr: x.pr, at }] : [];
    });
    return items.length ? [{ version: v.version, day: v.day, at: Math.max(...items.map((x) => x.at)), items }] : [];
  });
  return { notes: notes.sort((a, b) => b.at - a.at) };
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
