import { MAX_FEED_SIGNAL_BATCH, type FeedSignal, type FeedSignalFacts, type FeedSignalPatch, type FeedSignalState, type FeedStatus } from "@hx-aioa/protocol";

// 信息流反馈的纯逻辑 (#678): 本机旧标记怎么搬上服务端, 撤销写回什么, 条目显示成什么状态; 自测 feed-signals.check.ts
export const LEGACY_MARKS_KEY = "aioa.feed.marks";
export type LegacyMarks = Partial<Record<"used" | "star" | "dead", string[]>>;
// 旧标记三个可以同时有, 新的只留一个: 用过 > 收藏 > 失效
const LEGACY_ORDER: [keyof LegacyMarks, FeedSignalState][] = [
  ["used", "used"],
  ["star", "fav"],
  ["dead", "dead"],
];

export const factsOf = (s: Pick<FeedSignal, "state" | "label" | "note" | "rel" | "openedAt">): FeedSignalFacts => {
  const f: FeedSignalFacts = {};
  if (s.state) f.state = s.state;
  if (s.label) f.label = s.label;
  if (s.note) f.note = s.note;
  if (s.rel) f.rel = s.rel;
  if (s.openedAt) f.openedAt = s.openedAt;
  return f;
};

/** 本群要上传的旧标记: 只搬本群出现过的条目, 服务端已有状态的不覆盖; rest 是搬完后本机还剩的 (别的群的)。 */
export function legacyUpload(saved: LegacyMarks, group: string, keys: readonly string[], server: (key: string) => FeedSignalFacts): { patches: FeedSignalPatch[]; rest: LegacyMarks } {
  const here = new Set(keys);
  const patches: FeedSignalPatch[] = [];
  const done = new Set<string>();
  for (const [mark, state] of LEGACY_ORDER) {
    for (const key of saved[mark] ?? []) {
      if (!here.has(key) || done.has(key)) continue;
      done.add(key);
      if (!server(key).state && patches.length < MAX_FEED_SIGNAL_BATCH) patches.push({ group, item: key, state });
    }
  }
  const rest: LegacyMarks = {};
  for (const [mark] of LEGACY_ORDER) {
    const left = (saved[mark] ?? []).filter((k) => !done.has(k));
    if (left.length) rest[mark] = left;
  }
  return { patches, rest };
}

export const legacyEmpty = (m: LegacyMarks): boolean => !Object.values(m).some((v) => v && v.length > 0);

/** 撤销: 把 state / label / note / rel 写回改之前的样子 (打开记录不撤)。 */
export const restoreOf = (before: FeedSignalFacts): Omit<FeedSignalPatch, "group" | "item"> => ({ state: before.state ?? null, label: before.label ?? null, note: before.note ?? null, rel: before.rel ?? null });

/** 条目显示的状态: 我标了失效就是失效, 否则用推送方给的。 */
export const shownStatus = (pushed: FeedStatus | undefined, f: FeedSignalFacts): FeedStatus | undefined => (f.state === "dead" ? "dead" : pushed);

export type FeedTabId = "today" | "all" | "fav" | "used" | "noise";
/** 条目在不在这个页签: 收藏 / 用过按标记; 噪音只在噪音页, 今天与全部里移走 (正在淡出的先留着) */
export function feedInTab(tab: FeedTabId, today: boolean, f: FeedSignalFacts, leaving = false): boolean {
  if (tab === "noise") return f.label === "noise";
  if (tab === "fav" || tab === "used") return f.state === tab;
  if (f.label === "noise" && !leaving) return false;
  return tab === "all" || today;
}
