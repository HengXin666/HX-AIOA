import { bridgeJoinLate, CTX_MENTION_PREFIX, DISPATCH_FAIL_LABEL, IDLE_AFTER_MS, IDLE_ALL_TEXT, IDLE_DORMANT_MS, IDLE_FAIL_RECENT_MS, IDLE_REPEAT_MS, IDLE_SOURCE, IDLE_WAIT_LABEL, ctxHearsMention, ctxMention, ctxMentionAllows, idleWaitHead, type BoardItem, type CtxAgentBridge, type CtxGrant, type CtxIdleItem, type CtxIdleScan, type CtxIdleStale, type CtxIdleWait, type DispatchFailRow, type TopicLink } from "@hx-aioa/protocol";
import type { Core } from "../core";

// 无人干活与假状态的判定 (#1783, 切点 ctx.idle.scan 的 core 用它): 只读事实, 不碰网关与库, 单测直接喂
// now: 议题卡 "现在" (#27783, 认等主人评审 / 本人动作的明确标记)
export type IdleTopic = { id: number; room: string; title: string; by: string; last: number; links: TopicLink[]; now?: string };
export type IdleBoard = Pick<BoardItem, "id" | "title" | "state" | "who" | "updated" | "leadId">;
// dispatchers: 群 -> 有调度权限的令牌 id; leadRoom: 看板派活方令牌 id -> 它所在的群; closed: 已关闭或已合入的 GitHub issue / PR (owner/repo#n, 小写)
// leads (#1918): 真派活的人, 桥接最近一回合那条 @ 的发送者 (ctx:<令牌 id>), 键 "群#议题" 与 "群#" (群里所有议题合起来)
export type IdlePoints = {
  "ctx.idle.scan": { in: { uid: string; now: number }; out: CtxIdleScan };
  "ctx.idle.alert": { in: { uid: string; room: string; to: string[]; items: CtxIdleItem[]; text: string }; out: { sent: boolean; seq?: number } };
};
// stale (#28936): 失效的调度方 ctx:<令牌 id> -> 换成谁 / 为什么 (staleOf 给); 不在里面的照常 @
export type IdleFacts = { now: number; topics: IdleTopic[]; bridges: CtxAgentBridge[]; fails: DispatchFailRow[]; board: IdleBoard[]; closed: ReadonlySet<string>; dispatchers: ReadonlyMap<string, string[]>; leadRoom: ReadonlyMap<string, string>; leads?: ReadonlyMap<string, string[]>; owner?: string; stale?: ReadonlyMap<string, CtxIdleStale> };

const GH_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)(?:[/?#].*)?$/i;
const MINUTE = 60_000;
const NO_AGENT = "议题里没有接入的 Agent";
const NO_JOIN = "接入说明送达后没报到";
// #1853 d9: 无人干活的议题后面列群里空闲的接入, 最多这么多个; 带前置的看板行由推进器自动派 (#2424, advance.ts), 这里只给推进器派不出去的摆清谁空闲
export const IDLE_SPARE_MAX = 5;
const SPARE_KEY = ":可点名";
const OWNER = "主人";
const WAIT_LINKS = 3;
// #27783 等主人的明确标记, 只认议题卡 "现在": 【...】 里写着待评审 / 等决策 / 待点头一类, 或写着等主人 (本人) / 外部动作;
// 不带括号时认点名等主人的一句 "等 <主人名|主人> ...", 以及 (#28936) 不点名的 待评审 / 等看图点头 / 待验收 一类。【评审件·待出图】 这类还要干活的不算
const REVIEW_WORD = "(?:评审|决策|点头|拍板|验收|审阅|过目|看图|review)";
// "不用等评审" "无需评审" 一类是说不等, 不算
const NOT = "(?<!不用|无需|无须|不必|不|别)";
const BRACKET_RE = /【([^】]{1,40})】/g;
const URL_RE = /https?:\/\/[^\s)\]】>，。]+/g;
const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** leads 的键: 群加议题, 不给议题是全群。 */
export const leadKey = (room: string, topic?: number): string => `${room}#${topic ?? ""}`;

/** GitHub issue / PR 链接的键 owner/repo#n (小写); 别的链接给 null。 */
export function ghKey(url: string): string | null {
  const m = GH_RE.exec(url.trim());
  return m ? `${m[1]!.toLowerCase()}#${m[2]}` : null;
}

/** 议题卡 "现在" 写明在等主人: review 评审 / 决策 / 点头, external 主人本人的外部动作; 没写明给 null (照常判)。 */
export function idleWaitOf(now: string | undefined, owner = OWNER): CtxIdleWait | null {
  if (!now?.trim()) return null;
  const who = `(?:${[...new Set([owner, OWNER])].map(esc).join("|")})`;
  // 待评审 / 等 Heng_Xin 点头 / 等主人本人拍板 都算评审 (主人名可夹在中间)
  const review = new RegExp(`${NOT}(?:待|等)\\s*(?:${who}\\s*)?(?:本人\\s*)?${REVIEW_WORD}`, "i");
  const ownerWait = new RegExp(`(?:等|待)\\s*${who}`);
  for (const [, mark] of now.matchAll(BRACKET_RE)) {
    if (review.test(mark!)) return "review";
    if (ownerWait.test(mark!) || /本人|外部动作/.test(mark!)) return "external";
  }
  if (review.test(now)) return "review";
  const plain = new RegExp(`(?:等|待)\\s*${who}\\s*(?:本人)?\\s*(\\S{0,8})`).exec(now);
  if (!plain) return null;
  return /^(?:评审|决策|点头|拍板|确认|定)/.test(plain[1] ?? "") ? "review" : "external";
}

/** 主人的显示名, 提醒里写 "等 <它> 评审"。 */
export function ownerNameOf(core: Core): string {
  const u = core.users.get(core.users.ownerId());
  return u ? u.display || u.name : OWNER;
}

/** 议题 (进行中) 卡上写明在等主人就给类别; 自动换人与对账共用 (#27783: 点头前不占人)。 */
export function topicWaitOf(core: Core, topic?: number, owner?: string): CtxIdleWait | null {
  const t = topic ? core.chats.topics.get(topic) : undefined;
  return t?.status === "open" && t.card.now ? idleWaitOf(t.card.now, owner ?? ownerNameOf(core)) : null;
}

type StaleGrant = Pick<CtxGrant, "id" | "uid" | "created" | "expires" | "used" | "joined" | "target" | "perms" | "triggers" | "mention">;

/**
 * 失效的调度方 (#28936): 卡点要 @ 的 ctx:<令牌 id> 逐个认当前身份。令牌过期或已收回 gone; 同一网关 Agent 有更新的令牌 superseded, 改 @ 最新那把;
 * 收不到调度提醒的 @ (没报到, 只读, 不收主人的 @) deaf; 一天没用过 dormant。都不是的不进结果, 照常 @。
 */
export function staleOf(grants: readonly StaleGrant[], ids: Iterable<string>, owner: string, now: number): Map<string, CtxIdleStale> {
  const live = grants.filter((g) => g.expires > now);
  const byId = new Map(live.map((g) => [g.id, g]));
  const agentKey = (g: StaleGrant) => (g.target ? `${g.target.gateway}/${g.target.agentId}` : "");
  const newest = new Map<string, StaleGrant>();
  for (const g of live) {
    const k = agentKey(g);
    if (k && (newest.get(k)?.created ?? -1) < g.created) newest.set(k, g);
  }
  const out = new Map<string, CtxIdleStale>();
  for (const m of new Set(ids)) {
    if (!m.startsWith(CTX_MENTION_PREFIX)) continue;
    const g = byId.get(m.slice(CTX_MENTION_PREFIX.length));
    const next = g && newest.get(agentKey(g));
    const why = !g ? "gone" : next && next.id !== g.id ? "superseded" : !g.joined || !ctxHearsMention(g) || !ctxMentionAllows(g, owner) ? "deaf" : now - (g.used ?? g.joined ?? 0) > IDLE_DORMANT_MS ? "dormant" : null;
    if (why) out.set(m, { from: m, why, ...(why === "superseded" ? { to: ctxMention(next!.id) } : {}) });
  }
  return out;
}

const waitLinks = (t: IdleTopic): string[] => {
  const own = t.links.map((l) => l.url);
  return [...new Set(own.length ? own : [...(t.now ?? "").matchAll(URL_RE)].map((m) => m[0]))].slice(0, WAIT_LINKS);
};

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
export function idleJudge(f: IdleFacts): CtxIdleScan {
  const items: CtxIdleItem[] = [];
  const owner = f.owner ?? OWNER;
  // #28936 认当前身份: 失效的不 @, 换了新令牌的 @ 新的; 一层全失效就往下一层找
  const used = new Map<string, CtxIdleStale>();
  const current = (m: string): string[] => {
    const s = f.stale?.get(m);
    if (!s) return [m];
    used.set(m, s);
    return s.to && !f.stale?.has(s.to) ? [s.to] : [];
  };
  const first = (...tiers: string[][]): string[] => {
    for (const tier of tiers) {
      const to = [...new Set(tier.flatMap(current))];
      if (to.length) return to;
    }
    return [];
  };
  const roomDispatch = (room: string) => (f.dispatchers.get(room) ?? []).map(ctxMention);
  // 这个议题里最近真派活的人 > 议题开启人 (调度令牌) > 本群调度令牌 > 本群里派过活的人 (#1918 派活方多是桥接进来的云 Agent; #28936 最近派活的才是当前负责人, 排到开启人前)
  const toOf = (room: string, by: string, topic: number): string[] => first(f.leads?.get(leadKey(room, topic)) ?? [], by.startsWith(CTX_MENTION_PREFIX) ? [by] : [], roomDispatch(room), f.leads?.get(leadKey(room)) ?? []);
  for (const t of f.topics) {
    const at = { room: t.room, topic: t.id, to: toOf(t.room, t.by, t.id) };
    const head = `议题 #${t.id}「${t.title}」`;
    // #27783 卡上写明等主人评审 / 本人动作: 单列, 不报停滞, 不列可点名, 不提示结单, 不 @ 人
    const wait = idleWaitOf(t.now, owner);
    if (wait) {
      const links = waitLinks(t);
      items.push({ key: `wait:${t.id}:${wait}`, kind: "wait", room: t.room, topic: t.id, to: [], text: `${head} 等 ${owner} ${IDLE_WAIT_LABEL[wait]}: ${links.length ? links.join(" ") : `议题 #${t.id}`}` });
      continue;
    }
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
    const spare = spareText(f.bridges, t.room, t.id);
    // 有无可点名进键, 名单本身不进 (#1918): 部署前提醒过的同一卡点不再吞掉带可点名的新提醒, 名单换人也不刷屏
    items.push({ key: `idle:${t.id}:${reason}${spare ? SPARE_KEY : ""}`, kind: "idle", ...at, text: `${head} ${ago(f.now, last)}没人在干活: ${reason}${spare}` });
  }
  for (const r of f.board) {
    const room = r.leadId ? f.leadRoom.get(r.leadId) : undefined;
    if (r.state !== "doing" || !r.who || !room || idleWaitOf(r.title, owner)) continue;
    const bs = f.bridges.filter((b) => b.name === r.who);
    if (!bs.length || bs.some((b) => b.state === "working")) continue;
    const last = Math.max(r.updated ?? 0, ...bs.map((b) => b.lastActive));
    if (f.now - last < IDLE_AFTER_MS) continue;
    items.push({ key: `board:${r.id}`, kind: "board", room, to: first([ctxMention(r.leadId)], roomDispatch(room), f.leads?.get(leadKey(room)) ?? []), text: `看板「${r.title}」挂着进行中, 负责人 ${r.who} 已空闲 ${ago(f.now, last)}` });
  }
  const idleAll = !f.bridges.some((b) => b.state === "working") && items.some((i) => i.kind !== "close" && i.kind !== "wait");
  const sendable = (i: CtxIdleItem) => i.kind === "wait" || i.to.length > 0;
  return { items: items.filter(sendable), idleAll, noTo: items.filter((i) => !sendable(i)), ...(used.size ? { stale: [...used.values()] } : {}) };
}

/** 去重 (#2299 D26): 卡点没变 (同一键还在) 就不再 @, 过 IDLE_REPEAT_MS 才保底再送; 这一轮没了的键当场清掉, 再出现算变了马上送。 */
export function idleDue(items: CtxIdleItem[], sent: Record<string, number>, now: number): { due: CtxIdleItem[]; sent: Record<string, number> } {
  const live = new Set(items.map((i) => i.key));
  const keep = Object.fromEntries(Object.entries(sent).filter(([k, at]) => live.has(k) && now - at < IDLE_REPEAT_MS));
  const due = items.filter((i) => keep[i.key] === undefined);
  for (const i of due) keep[i.key] = now;
  return { due, sent: keep };
}

/** 一个群的提醒正文: 开头 @ 调度方 (只为卡点), 整站无人干活时点明, 每条卡点一行; 等主人的单列一段在后; 只写事实。 */
export function idleText(names: string[], items: CtxIdleItem[], idleAll: boolean, owner = OWNER): string {
  const stuck = items.filter((i) => i.kind !== "wait");
  const wait = items.filter((i) => i.kind === "wait");
  const at = names.map((n) => `@${n} `).join("");
  return [
    `${at}${IDLE_SOURCE.name} (每半小时对一次账):`,
    ...(idleAll && stuck.length ? [IDLE_ALL_TEXT] : []),
    ...stuck.map((i) => `- ${i.text}`),
    ...(wait.length ? [idleWaitHead(owner), ...wait.map((i) => `- ${i.text}`)] : []),
  ].join("\n");
}

const CUT = "…";

/** 一个群的卡点按正文上限分几条 (#1853): 拼成一条超 max 会被 messageInput 拒发; 单条卡点自己就超长时截短。 */
export function idleChunks(items: CtxIdleItem[], max: number, render: (part: CtxIdleItem[]) => string): CtxIdleItem[][] {
  const out: CtxIdleItem[][] = [];
  let cur: CtxIdleItem[] = [];
  for (const raw of items) {
    const over = render([raw]).length - max;
    const i = over > 0 ? { ...raw, text: raw.text.slice(0, Math.max(0, raw.text.length - over - CUT.length)) + CUT } : raw;
    if (cur.length && render([...cur, i]).length > max) (out.push(cur), (cur = []));
    cur.push(i);
  }
  if (cur.length) out.push(cur);
  return out;
}
