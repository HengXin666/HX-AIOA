import { bridgeJoinLate, CTX_MENTION_PREFIX, DISPATCH_FAIL_LABEL, IDLE_AFTER_MS, IDLE_ALL_TEXT, IDLE_FAIL_RECENT_MS, IDLE_REPEAT_MS, IDLE_SOURCE, ctxMention, type BoardItem, type CtxAgentBridge, type CtxIdleItem, type CtxIdleScan, type DispatchFailRow, type TopicLink } from "@hx-aioa/protocol";

// 无人干活与假状态的判定 (#1783, 切点 ctx.idle.scan 的 core 用它): 只读事实, 不碰网关与库, 单测直接喂
export type IdleTopic = { id: number; room: string; title: string; by: string; last: number; links: TopicLink[] };
export type IdleBoard = Pick<BoardItem, "id" | "title" | "state" | "who" | "updated" | "leadId">;
// dispatchers: 群 -> 有调度权限的令牌 id; leadRoom: 看板派活方令牌 id -> 它所在的群; closed: 已关闭或已合入的 GitHub issue / PR (owner/repo#n, 小写)
export type IdlePoints = {
  "ctx.idle.scan": { in: { uid: string; now: number }; out: CtxIdleScan };
  "ctx.idle.alert": { in: { uid: string; room: string; to: string[]; items: CtxIdleItem[]; text: string }; out: { sent: boolean } };
};
export type IdleFacts = { now: number; topics: IdleTopic[]; bridges: CtxAgentBridge[]; fails: DispatchFailRow[]; board: IdleBoard[]; closed: ReadonlySet<string>; dispatchers: ReadonlyMap<string, string[]>; leadRoom: ReadonlyMap<string, string> };

const GH_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)(?:[/?#].*)?$/i;
const MINUTE = 60_000;
const NO_AGENT = "议题里没有接入的 Agent";
const NO_JOIN = "接入说明送达后没报到";
// #1853 d9: 无人干活的议题后面列群里空闲的接入, 最多这么多个; 只摆清谁空闲, 由派活的人点名, 不自动派
export const IDLE_SPARE_MAX = 5;

/** GitHub issue / PR 链接的键 owner/repo#n (小写); 别的链接给 null。 */
export function ghKey(url: string): string | null {
  const m = GH_RE.exec(url.trim());
  return m ? `${m[1]!.toLowerCase()}#${m[2]}` : null;
}

const ago = (now: number, at: number) => `${Math.max(1, Math.round((now - at) / MINUTE))} 分钟`;

function stateText(b: CtxAgentBridge): string {
  if (bridgeJoinLate(b)) return `${b.name} ${b.reason}`;
  if (b.state === "timeout") return `${b.name} 叫不醒 (上一回合超时没回)`;
  if (b.state === "error") return `${b.name} 出错${b.reason ? `: ${b.reason}` : ""}`;
  if (b.state === "pending") return `${b.name} 待报到`;
  return `${b.name} 空闲`;
}

/** 群里空闲的接入 (本议题的在前, 同 Agent 名只列一次), 给 "空闲可点名: A (议题 #x), B (群里待命)"; 没有给空串。 */
export function spareText(bridges: CtxAgentBridge[], room: string, topic: number): string {
  const idle = bridges.filter((b) => b.room === room && b.state === "idle" && !bridges.some((o) => o.name === b.name && o.state === "working"));
  const names = new Map<string, string>();
  for (const b of [...idle.filter((b) => b.topic === topic), ...idle.filter((b) => b.topic !== topic)]) if (!names.has(b.name)) names.set(b.name, `${b.name} (${b.topic ? `议题 #${b.topic}` : "群里待命"})`);
  const list = [...names.values()].slice(0, IDLE_SPARE_MAX);
  return list.length ? `; 空闲可点名: ${list.join(", ")}` : "";
}

/** 卡住的议题 (无人干活, 后面列群里空闲可点名的; 待报到超时), 关联全关可结单的议题, 看板进行中但负责人空闲的行; 没有调度方可 @ 的不出 (不 @ 主人)。 */
export function idleJudge(f: IdleFacts, sink?: { dropped?: number }): CtxIdleScan {
  const items: CtxIdleItem[] = [];
  const toOf = (room: string, by: string) => (by.startsWith(CTX_MENTION_PREFIX) ? [by] : (f.dispatchers.get(room) ?? []).map(ctxMention));
  for (const t of f.topics) {
    const at = { room: t.room, topic: t.id, to: toOf(t.room, t.by) };
    const head = `议题 #${t.id}「${t.title}」`;
    const gh = [...new Set(t.links.flatMap((l) => ghKey(l.url) ?? []))];
    if (gh.length && gh.every((k) => f.closed.has(k))) {
      items.push({ key: `close:${t.id}`, kind: "close", ...at, text: `${head} 关联的 ${gh.length} 个 issue/PR 都已关闭或合入, 可结单` });
      continue;
    }
    const mine = f.bridges.filter((b) => b.room === t.room && b.topic === t.id);
    const stuck = mine.filter((b) => (b.state === "pending" && f.now - b.lastActive >= IDLE_AFTER_MS) || bridgeJoinLate(b));
    for (const b of stuck) items.push({ key: `pending:${t.id}:${b.id}`, kind: "pending", ...at, text: `${head} ${b.name} 待报到已 ${ago(f.now, b.lastActive)} (${b.reason ?? NO_JOIN})` });
    const live = mine.some((b) => b.state === "working" || (b.state === "pending" && f.now - b.lastActive < IDLE_AFTER_MS));
    const last = Math.max(t.last, ...mine.map((b) => b.lastActive));
    if (live || stuck.length || f.now - last < IDLE_AFTER_MS) continue;
    const fails = f.fails.filter((r) => r.room === t.room && r.topic === t.id && f.now - r.at < IDLE_FAIL_RECENT_MS).map((r) => `${r.name} ${DISPATCH_FAIL_LABEL[r.kind]}`);
    const why = [...new Set([...mine.map(stateText), ...fails])];
    const reason = why.length ? why.join("; ") : NO_AGENT;
    items.push({ key: `idle:${t.id}:${reason}`, kind: "idle", ...at, text: `${head} ${ago(f.now, last)}没人在干活: ${reason}${spareText(f.bridges, t.room, t.id)}` });
  }
  for (const r of f.board) {
    const room = r.leadId ? f.leadRoom.get(r.leadId) : undefined;
    if (r.state !== "doing" || !r.who || !room) continue;
    const bs = f.bridges.filter((b) => b.name === r.who);
    if (!bs.length || bs.some((b) => b.state === "working")) continue;
    const last = Math.max(r.updated ?? 0, ...bs.map((b) => b.lastActive));
    if (f.now - last < IDLE_AFTER_MS) continue;
    items.push({ key: `board:${r.id}`, kind: "board", room, to: [ctxMention(r.leadId)], text: `看板「${r.title}」挂着进行中, 负责人 ${r.who} 已空闲 ${ago(f.now, last)}` });
  }
  const idleAll = !f.bridges.some((b) => b.state === "working") && items.some((i) => i.kind !== "close");
  const kept = items.filter((i) => i.to.length);
  if (sink) sink.dropped = items.length - kept.length; // #1853 d13: 没调度方可 @ 丢掉的条数记进本轮记录
  return { items: kept, idleAll };
}

/** 去重: IDLE_REPEAT_MS 内提醒过的同一键不再送; 返回这次要送的与要存的记录 (过期的删掉)。 */
export function idleDue(items: CtxIdleItem[], sent: Record<string, number>, now: number): { due: CtxIdleItem[]; sent: Record<string, number> } {
  const keep = Object.fromEntries(Object.entries(sent).filter(([, at]) => now - at < IDLE_REPEAT_MS));
  const due = items.filter((i) => keep[i.key] === undefined);
  for (const i of due) keep[i.key] = now;
  return { due, sent: keep };
}

/** 一个群的提醒正文: 开头 @ 调度方, 整站无人干活时点明, 每条卡点一行; 只写事实。 */
export function idleText(names: string[], items: CtxIdleItem[], idleAll: boolean): string {
  return [`${names.map((n) => `@${n}`).join(" ")} ${IDLE_SOURCE.name} (每半小时对一次账):`, ...(idleAll ? [IDLE_ALL_TEXT] : []), ...items.map((i) => `- ${i.text}`)].join("\n");
}

const CUT = "…";

/** #1853 d13: 一个群的卡点按正文上限分成几条 (每条 idleText 不超 max); 单条本身超长的截短。原来整群一条, 超 8000 字被 messageInput 拒, 静默没发。 */
export function idleChunks(names: string[], items: CtxIdleItem[], idleAll: boolean, max: number): CtxIdleItem[][] {
  const head = idleText(names, [], idleAll).length;
  const room = Math.max(1, max - head - 3); // 换行与 "- "
  const out: CtxIdleItem[][] = [];
  let cur: CtxIdleItem[] = [];
  let len = head;
  for (const raw of items) {
    const i = raw.text.length > room ? { ...raw, text: raw.text.slice(0, room - CUT.length) + CUT } : raw;
    const add = i.text.length + 3;
    if (cur.length && len + add > max) (out.push(cur), (cur = []), (len = head));
    cur.push(i);
    len += add;
  }
  if (cur.length) out.push(cur);
  return out;
}
