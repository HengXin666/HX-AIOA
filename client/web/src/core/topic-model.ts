import { TOPIC_STATUS_TEXT, TOPIC_TRACK_FIELDS, TOPIC_TRACK_FIELD_TEXT, topicMsgKind, trackValueText, type Envelope, type Topic, type TopicEdit, type TopicField, type TopicLink, type TopicLinkKind, type TopicStatus, type TopicTrackField, type TopicTrackValue, type TopicValue } from "@hx-aioa/protocol";

// 议题 (#832, 设计 docs/design/product/topic.md 第 7 节): 群流怎么排, 卡上写什么, 开成议题的起点与勾选; 纯函数, 自测 topic-model.check.ts
type Msg = Exclude<Envelope, { kind: "metric" }>;

/** 群流里的议题卡或结论消息带的议题 (服务端填 data.topic)。 */
export const topicOf = (m: Msg): Topic | undefined => (m.kind === "event" ? m.data.topic : undefined);
/** 议题卡还是结论消息; 普通消息为 null。 */
export const topicKind = (m: Msg): "card" | "end" | null => topicMsgKind(m);
/** 发进议题的消息: 群流不显示, 只在议题里。 */
export const inTopic = (m: Msg): number | undefined => m.topic;
/** 会话列表每群的最后一条 (#17940): 议题内消息群流看不到, 不能当预览; 旧缓存里留下的也一并丢掉。 */
export function streamLasts<T extends Msg>(last: Readonly<Record<string, T | undefined>>): Record<string, T | undefined> {
  return Object.fromEntries(Object.entries(last).filter(([, m]) => m && inTopic(m) === undefined));
}

/**
 * 群流翻一页 (#16995, #1326): 服务端带 stream=1 只回群流, 这里只再去掉删除墓碑与本机删掉的 (议题内消息照滤, 兼容没升级的服务端);
 * 原始条数满一页才可能还有更早的, 游标按这页原始最早一条走, 去掉的几条不影响不重不漏。
 */
export function streamPage(raw: readonly Envelope[], limit: number, keep: (m: Msg) => boolean): { shown: Msg[]; cursor: number | undefined; more: boolean } {
  const shown = raw.filter((m): m is Msg => m.kind !== "metric" && inTopic(m) === undefined && keep(m));
  return { shown, cursor: raw[0]?.seq, more: raw.length >= limit };
}

/** 群流里的位置 (#904 主流严格按时间): 每条按自己的 seq, 议题卡也是 (每次改动换新 seq, 就在最新那次的位置); 撤回的按原 seq。 */
export function streamPos(m: Msg): number {
  return m.deleted?.seq || m.seq;
}

// 群流的一行: 普通消息, 或一张议题卡带着开议题时从群流收进去的消息 (原消息不动, 折进卡里)
export type StreamRow = { m: Msg; folded: Msg[] };

/**
 * 切点 ui.chat.topic.stream 的 core: 议题内消息不出; 议题卡在自己最新的 seq (调用方已按 streamPos 排好); 收进议题的群消息折进它的卡, 卡不在本地时照常显示。
 * 已结的议题群流只留一张卡 (#1086): 卡在本地且已结时结论消息不再单出一行 (卡结单时换到结单那一刻的 seq, 带现算的参与者与条数);
 * 只看状态不看谁先谁后, 历史上已结的同样只剩一张; 卡不在本地时结论消息照常显示。
 */
export function topicStream(items: readonly Msg[]): StreamRow[] {
  const owner = new Map<number, number>();
  const closed = new Set<number>();
  for (const m of items) {
    const t = topicKind(m) === "card" ? topicOf(m) : undefined;
    if (!t) continue;
    for (const s of t.collected) owner.set(s, t.id);
    if (t.status !== "open") closed.add(t.id);
  }
  const folded = new Map<number, Msg[]>();
  const rows: StreamRow[] = [];
  for (const m of items) {
    if (inTopic(m) !== undefined) continue;
    if (topicKind(m) === "end" && closed.has(topicOf(m)!.id)) continue;
    const to = topicKind(m) ? undefined : owner.get(m.seq);
    if (to !== undefined) {
      folded.set(to, [...(folded.get(to) ?? []), m]);
      continue;
    }
    rows.push({ m, folded: [] });
  }
  return rows.map((r) => {
    const t = topicKind(r.m) === "card" ? topicOf(r.m) : undefined;
    return t ? { ...r, folded: folded.get(t.id) ?? [] } : r;
  });
}

/** 能收进议题的群消息 (同服务端 topicAnchor 的候选): 不是议题卡 / 结论, 不在议题里, 没撤回删除, 没被别的议题收走。 */
export function collectable(m: Msg, taken: ReadonlySet<number>): boolean {
  return !topicKind(m) && inTopic(m) === undefined && !m.deleted && !taken.has(m.seq);
}

/** 已被某个议题收走的群消息 seq。 */
export function takenSeqs(items: readonly Msg[]): Set<number> {
  const out = new Set<number>();
  for (const m of items) for (const s of (topicKind(m) === "card" && topicOf(m)?.collected) || []) out.add(s);
  return out;
}

// 开成议题的选择态: 起点 + 起点之后去掉勾选的 (记 "去掉的" 而不是 "选中的": 起点往前拖时新纳入的默认选中)
export type Pick = { anchor: number; off: ReadonlySet<number> };

/** 服务端给的默认起点与勾选 (切点 topic.anchor.collect) 换成选择态: 起点之后不在 seqs 里的记为去掉。 */
export function pickFrom(cands: readonly number[], anchor: number, seqs: readonly number[]): Pick {
  const on = new Set(seqs);
  return { anchor, off: new Set(cands.filter((s) => s >= anchor && !on.has(s))) };
}

/** 选中的 seq: 起点及之后, 没去掉的。 */
export const picked = (cands: readonly number[], p: Pick): number[] => cands.filter((s) => s >= p.anchor && !p.off.has(s));

/** 拖动起点到离 y 最近的一条之前; rows 是候选的 [seq, 顶边 y], 按 y 升序。 */
export function anchorAt(rows: readonly (readonly [number, number])[], y: number): number | null {
  if (!rows.length) return null;
  let best = rows[0]!;
  for (const r of rows) if (Math.abs(r[1] - y) < Math.abs(best[1] - y)) best = r;
  return best[0];
}

/** 键盘挪起点: 上一条 / 下一条候选。 */
export function anchorStep(cands: readonly number[], anchor: number, dir: -1 | 1): number {
  const i = cands.indexOf(anchor);
  if (i < 0) return cands[0] ?? anchor;
  return cands[Math.min(cands.length - 1, Math.max(0, i + dir))]!;
}

/** 有没有 @ 到 Agent (外接令牌 ctx:, 定时巡群 agent:): 输入框上方才出 开成议题 开关。 */
export const mentionsAgent = (ids: readonly string[]): boolean => ids.some((id) => id.startsWith("ctx:") || id.startsWith("agent:"));

/** 开成议题的标题预填: 首行去掉开头的 @名字, 截到 TITLE_PREFILL 字。 */
export const TITLE_PREFILL = 40;
export function titleFrom(text: string, tags: readonly string[] = []): string {
  let line = (text.split("\n").find((l) => l.trim()) ?? "").trim();
  for (let again = true; again; ) {
    again = false;
    for (const t of [...tags].sort((a, b) => b.length - a.length)) {
      if (t && line.startsWith(t)) {
        line = line.slice(t.length).trimStart();
        again = true;
      }
    }
  }
  return [...line].slice(0, TITLE_PREFILL).join("");
}

/** 关联链接按地址认种类: GitHub issue / PR, 其余是链接 (需求单要手选)。 */
export function linkKindOf(url: string): TopicLinkKind {
  if (/\/issues\/\d+/.test(url)) return "issue";
  if (/\/pull\/\d+/.test(url)) return "pr";
  return "url";
}
export const LINK_KIND_TEXT: Record<TopicLinkKind, string> = { issue: "issue", pr: "PR", req: "需求单", url: "链接" };

/** 关联的短名: "issue #831 标题" / "PR #812" / 主机名 + 路径。 */
export function linkLabel(l: TopicLink): string {
  const n = /\/(?:issues|pull)\/(\d+)/.exec(l.url)?.[1];
  const head = l.kind === "issue" || l.kind === "pr" ? `${LINK_KIND_TEXT[l.kind]}${n ? ` #${n}` : ""}` : LINK_KIND_TEXT[l.kind];
  if (l.title) return `${head} ${l.title}`;
  if (n) return head;
  try {
    const u = new URL(l.url);
    return `${head} ${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return `${head} ${l.url}`;
  }
}

/** 群的 Git 项目 (群资料 repo) 自动带进关联, 已有同地址的不重复。 */
export function withRepo(links: readonly TopicLink[], repo: string | undefined): TopicLink[] {
  if (!repo || links.some((l) => l.url === repo)) return [...links];
  return [...links, { kind: "url", url: repo, title: "群 Git 项目" }];
}

// 卡上的状态胶囊: 进行中 primary, 已结 success, 放弃 muted
export const TOPIC_TONE: Record<TopicStatus, "primary" | "success" | "muted"> = { open: "primary", done: "success", dropped: "muted" };
export const topicStatusText = (s: TopicStatus): string => TOPIC_STATUS_TEXT[s];

/** 群流卡片上写什么 (切点 ui.chat.topic.card 的文案, 同安卓 TopicCardView): 进行中的卡是目标与现在, 已结的卡与结论消息一样只写结论 (#1086); 头像行的 "N 人参与 · M 条 · 时间"。 */
export function topicFace(t: Topic, kind: "card" | "end"): { lines: { label: string; text: string }[]; go: string } {
  if (kind === "end" || t.status !== "open") return { lines: [{ label: "结论", text: t.card.conclusion ?? t.card.goal }], go: "看过程" };
  const lines = [{ label: "目标", text: t.card.goal }];
  if (t.card.now) lines.push({ label: "现在", text: t.card.now });
  return { lines, go: "进入议题" };
}

// 参与者: 开议题的人 + 议题里与收进来的消息的发送者, 先出现的在前
export type Who = { id: string; name: string; uid?: string };
export function participants(t: Topic, msgs: readonly Msg[], nameOf: (id: string) => string): Who[] {
  const out = new Map<string, Who>();
  const add = (id: string, name: string, uid?: string) => {
    if (!out.has(id)) out.set(id, { id, name, ...(uid ? { uid } : {}) });
  };
  const by = t.by.startsWith("ctx:") || t.by.startsWith("agent:") ? t.by : `user:${t.by}`;
  add(by, nameOf(by), by.startsWith("user:") ? t.by : undefined);
  for (const m of msgs) add(m.source.id, m.source.name, m.by);
  return [...out.values()];
}

/** "3 人参与 · 14 条" */
export const topicCount = (people: number, count: number): string => [people ? `${people} 人参与` : "", `${count} 条`].filter(Boolean).join(" · ");

// 改卡留痕 (切点 ui.chat.topic.view): "小明的助手 更新了议题卡: 现在", 回退写 "回退了"
export const FIELD_TEXT: Record<TopicField, string> = { title: "标题", tag: "分类", goal: "目标", now: "现在", story: "来龙去脉", conclusion: "结论", refs: "引用", links: "关联", status: "状态", ...TOPIC_TRACK_FIELD_TEXT };
export const topicEditLine = (e: TopicEdit): string => `${e.name} ${e.reverted ? "回退了" : "更新了"}议题卡: ${FIELD_TEXT[e.field]}`;

/** 改前改后的一句话 (空写 "无")。 */
export function editValueText(field: TopicField, v: TopicValue): string {
  if (v === null || v === "" || (Array.isArray(v) && !v.length)) return "无";
  if (field === "status" && typeof v === "string") return TOPIC_STATUS_TEXT[v as TopicStatus] ?? v;
  if (field === "refs" && Array.isArray(v)) return (v as number[]).map((s) => `#${s}`).join(" ");
  if (field === "links" && Array.isArray(v)) return (v as TopicLink[]).map(linkLabel).join(", ");
  if ((TOPIC_TRACK_FIELDS as readonly string[]).includes(field)) return trackValueText(field as TopicTrackField, v as TopicTrackValue);
  return String(v);
}

// 右栏筛选: 进行中 / 已结 (含放弃) / 全部
export type TopicFilter = "open" | "closed" | "all";
export const TOPIC_FILTERS: { value: TopicFilter; label: string }[] = [
  { value: "open", label: "进行中" },
  { value: "closed", label: "已结" },
  { value: "all", label: "全部" },
];
/** 按筛选取 (顺序是服务端 topic.list.order 给的, 不重排)。 */
export const topicFilter = (list: readonly Topic[], f: TopicFilter): Topic[] => list.filter((t) => f === "all" || (f === "open" ? t.status === "open" : t.status !== "open"));

// 未读: 议题里别人发的, 晚于上次看议题的时刻
export function topicUnread(msgs: readonly Msg[], seenAt: number, me: string | undefined): number {
  return msgs.filter((m) => m.ts > seenAt && (!me || m.by !== me)).length;
}

/** 开成议题开关的本机记忆键: 每人每群一份 (服务端没有按人按群的偏好, 不为它改服务端)。 */
export const topicOpenKey = (uid: string, channel: string): string => `aioa.topic.open.${uid}.${channel}`;
