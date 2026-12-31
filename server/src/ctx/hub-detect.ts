import { HUB_KIND_LABEL, HUB_LIMITS, type HubHit, type HubLevel, type HubLimits, type HubMsg, type HubShadowHit, type HubSnapshot, type HubThread } from "@hx-aioa/protocol";

// Hub 五个检测器 (#2421, 切点 hub.detect 的 core): 纯函数, 只读线程与账本快照, 单测直接喂
// 阈值没定 (HUB_LIMITS 空) 时: 乒乓按 "又问了一遍" / "账本连着没变" 记, 超轮不判; 等待环, 超 reply_by, 租约过期本身不需要阈值
export type HubPoints = {
  "hub.detect": { in: { uid: string; snap: HubSnapshot; now: number }; out: { hits: HubHit[] } };
  "hub.shadow": { in: { uid: string; hits: HubHit[] }; out: { shadow: HubShadowHit[]; pass: HubHit[] } };
  "hub.escalate": { in: { uid: string; hit: HubHit; level: HubLevel; snap: HubSnapshot; dispatchers: string[] }; out: { to: string[]; text: string; stances: { who: string; text: string }[]; options: { id: string; label: string }[] } };
};

const MINUTE_MS = 60_000;
const ASKS = new Set<HubMsg["kind"]>(["request", "question"]);
const REPLIES = new Set<HubMsg["kind"]>(["ack", "answer", "result", "accept", "reject"]);
const TURNS = new Set<HubMsg["kind"]>(["progress", "answer"]);

/** 问题指纹: 去掉空白与标点, 转小写后的 FNV-1a 哈希; 同一个问题换个标点或空格还是同一个。 */
export function questionPrint(text: string): string {
  const s = text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16);
}

const other = (t: HubThread, who: string) => (who === t.from ? t.to : t.from);
const base = (t: HubThread) => ({ room: t.room, topic: t.topic, thread: t.id, parties: [t.from, t.to] });

/** 乒乓: 同一线程里同一问题被问了不止一次, 或连续几条 progress / answer 落库时议题账本没变。 */
export function pingpongOf(t: HubThread, sigs: Record<number, string> | undefined, limits: HubLimits): HubHit[] {
  const out: HubHit[] = [];
  const counts = new Map<string, { n: number; text: string }>();
  for (const m of t.msgs) if (m.kind === "question" && m.text) {
    const k = questionPrint(m.text);
    counts.set(k, { n: (counts.get(k)?.n ?? 0) + 1, text: m.text });
  }
  const [print, top] = [...counts].sort((a, b) => b[1].n - a[1].n)[0] ?? [];
  if (print && top && (limits.pingpong === undefined ? top.n > 1 : top.n >= limits.pingpong)) out.push({ kind: "pingpong", key: `pingpong:${t.id}`, ...base(t), evidence: `${t.from} 与 ${t.to} 就同一问题来回 ${top.n} 次: ${top.text.slice(0, 60)}`, measure: top.n });
  if (out.length || !sigs) return out;
  let run = 0;
  let best = 0;
  let prev: string | undefined;
  for (const m of t.msgs.filter((x) => TURNS.has(x.kind))) {
    const sig = sigs[m.seq];
    run = sig !== undefined && sig === prev ? run + 1 : 0;
    best = Math.max(best, run);
    prev = sig;
  }
  if (best > 0 && (limits.still === undefined || best >= limits.still)) out.push({ kind: "pingpong", key: `pingpong:${t.id}`, ...base(t), evidence: `${t.from} 与 ${t.to} 连续 ${best + 1} 轮进展或回答, 议题账本没变`, measure: best + 1 });
  return out;
}

/** 线程里还没回的请求或问题: 发出后对方再没说过话的那条。 */
export function openAsks(t: HubThread): HubMsg[] {
  return t.msgs.filter((m) => ASKS.has(m.kind) && !t.msgs.some((r) => r.seq > m.seq && r.from === other(t, m.from) && REPLIES.has(r.kind)));
}

/** 等待环: 没回的请求 / 问题是 发问方 → 被问方 的边, 本地 Agent 上报的 blocked{dep} 同样算边; 图里每个环报一次。 */
export function waitCycles(snap: HubSnapshot): HubHit[] {
  const edges = new Map<string, Map<string, { room: string; topic?: number; thread?: string }>>();
  const add = (a: string, b: string, at: { room: string; topic?: number; thread?: string }) => {
    if (a === b) return;
    if (!edges.has(a)) edges.set(a, new Map());
    if (!edges.get(a)!.has(b)) edges.get(a)!.set(b, at);
  };
  for (const t of snap.threads) for (const m of openAsks(t)) add(m.from, other(t, m.from), { room: t.room, topic: t.topic, thread: t.id });
  const roomOf = new Map(snap.ledgers.map((l) => [l.topic, l.room]));
  for (const b of snap.blocked) add(b.who, b.on, { room: (b.topic && roomOf.get(b.topic)) || "", ...(b.topic ? { topic: b.topic } : {}) });
  const seen = new Set<string>();
  const out: HubHit[] = [];
  const walk = (path: string[]) => {
    const last = path[path.length - 1]!;
    for (const [next] of edges.get(last) ?? []) {
      const at = path.indexOf(next);
      if (at >= 0) {
        const ring = path.slice(at);
        const key = `wait_cycle:${[...ring].sort().join(">")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const first = edges.get(ring[0]!)!.get(ring[1] ?? ring[0]!)!;
        out.push({ kind: "wait_cycle", key, room: first.room, ...(first.topic ? { topic: first.topic } : {}), ...(first.thread ? { thread: first.thread } : {}), parties: ring, evidence: `${[...ring, ring[0]].join(" 等 ")}`, measure: ring.length });
      } else walk([...path, next]);
    }
  };
  for (const start of edges.keys()) walk([start]);
  return out;
}

/** 超轮数: 线程轮数超过上限; 上限没定时不判。 */
export function overRounds(t: HubThread, limits: HubLimits): HubHit[] {
  return limits.rounds !== undefined && t.round > limits.rounds ? [{ kind: "over_rounds", key: `over_rounds:${t.id}`, ...base(t), evidence: `${t.from} 与 ${t.to} 已 ${t.round} 轮`, measure: t.round }] : [];
}

/** hop 超限: 机器人接力超过上限停下的那条 @, 每个议题 (不在议题里的按那条消息) 一条 over_rounds。 */
export function hopOver(snap: HubSnapshot): HubHit[] {
  return (snap.hops ?? []).map((h) => ({ kind: "over_rounds", key: `over_rounds:hop:${h.topic ?? `${h.room}#${h.seq}`}`, room: h.room, ...(h.topic ? { topic: h.topic } : {}), parties: [h.from, h.to], evidence: `${h.from} @ ${h.to} 接力到第 ${h.hop} 层, 超过上限已停 (消息 #${h.seq})`, measure: h.hop }));
}

/** 超 reply_by: 请求或问题过了最晚回复时间, 对方还没回。 */
export function replyLate(t: HubThread, now: number): HubHit[] {
  const late = openAsks(t).filter((m) => m.reply_by !== undefined && m.reply_by < now);
  const m = late[0];
  return m ? [{ kind: "reply_late", key: `reply_late:${t.id}`, ...base(t), evidence: `${other(t, m.from)} 没回 ${m.from} 的${m.kind === "request" ? "请求" : "问题"} (第 ${m.seq} 条), 已过最晚回复时间 ${Math.ceil((now - m.reply_by!) / MINUTE_MS)} 分钟`, measure: now - m.reply_by! }] : [];
}

/** 租约过期: 议题负责人租约到期没续。 */
export function leaseExpired(snap: HubSnapshot, now: number): HubHit[] {
  return snap.ledgers.flatMap((l) => (l.owner && l.owner.lease <= now ? [{ kind: "lease_expired" as const, key: `lease_expired:${l.topic}`, room: l.room, topic: l.topic, parties: [l.owner.id], evidence: `议题 #${l.topic} 负责人 ${l.owner.id} 租约已过期${l.owner.parent ? `, 该交回 ${l.owner.parent}` : ""}`, measure: now - l.owner.lease }] : []));
}

/** hub.detect 的 core: 五个检测器合起来, 同一键只留一条。 */
export function hubDetect(snap: HubSnapshot, now: number, limits: HubLimits = HUB_LIMITS): HubHit[] {
  const hits = [...snap.threads.flatMap((t) => [...pingpongOf(t, snap.sigs?.[t.id], limits), ...overRounds(t, limits), ...replyLate(t, now)]), ...waitCycles(snap), ...leaseExpired(snap, now), ...hopOver(snap)];
  const byKey = new Map(hits.map((h) => [h.key, h]));
  return [...byKey.values()];
}

/** 一条命中的一行字: 种类标签加证据。 */
export const hubLine = (h: Pick<HubHit, "kind" | "evidence" | "topic">): string => `${h.topic ? `议题 #${h.topic} ` : ""}${HUB_KIND_LABEL[h.kind]}: ${h.evidence}`;
