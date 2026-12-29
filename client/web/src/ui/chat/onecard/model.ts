import { CTX_MENTION_PREFIX, MENTION_AGENT_PREFIX, PROGRESS_LANE_LABEL, ctxWorkOf, globalProgress, topicMsgKind, type Envelope, type MentionDelivery, type PresenceEntry, type Topic } from "@hx-aioa/protocol";

// #2340 群流 "一件事一张卡" 的分组层 (纯函数, 自测 model.check.ts): 群流消息 -> 画什么。
// 人 (或 Agent) @ Agent 的那条是锚, 之后回它的回复, 回执, 送达出错, 引用它的补充都收进锚下的一张卡;
// 议题卡在群流只留 "变化一行"; 其余消息照旧一条一行。状态只取一处: 在线状态 (presence 的 work, 同底部胶囊与群头) > 回复 > 投递状态。
type Msg = Exclude<Envelope, { kind: "metric" }>;
type Data = { title?: string; summary?: string; topic?: Topic; rcpt?: { seq?: number }; card?: { state?: string; face?: { src?: number }; parts?: { type?: string; ins?: number }[] } };
const dataOf = (m: Msg): Data => (m.kind === "event" ? (m.data as Data) : {});
const textOf = (m: Msg): string => {
  const d = dataOf(m);
  return (d.summary ?? d.title ?? "").trim();
};

/** 一张卡: 锚与收进来的消息 (按 seq), 卡上的 Agent (被 @ 的在前, 没被 @ 但回了的跟在后面)。 */
export type CardAgent = { id: string; name: string; asked: boolean };
export type OneCardGroup = { anchor: Msg; agents: CardAgent[]; folded: Msg[] };
export type TopicDelta = { m: Msg; topic: Topic; from?: string; to: string; seqs: number[] };
export type OneRow = { kind: "msg"; m: Msg } | { kind: "card"; g: OneCardGroup } | { kind: "topic"; d: TopicDelta };

const ADD_MS = 5 * 60_000;
export const agentMentionsOf = (m: Msg): string[] => (m.mentions ?? []).filter((x) => x.startsWith(CTX_MENTION_PREFIX) || x.startsWith(MENTION_AGENT_PREFIX));
const isAgent = (m: Msg): boolean => m.source.type === "ctx" || m.source.id.startsWith(CTX_MENTION_PREFIX);
const isHuman = (m: Msg): boolean => m.source.type === "user";
const isTopicMsg = (m: Msg): boolean => topicMsgKind(m) !== null;
// 卡上补充插过的 (回合卡 note.ins, #29821)
const insOf = (m: Msg): number[] => (dataOf(m).card?.parts ?? []).flatMap((p) => (p.type === "note" && typeof p.ins === "number" ? [p.ins] : []));
// 这条接在哪一条后面: 引用, 回执, 回合卡的来源
const linksOf = (m: Msg): number[] => [m.reply?.seq, dataOf(m).rcpt?.seq, dataOf(m).card?.face?.src].filter((x): x is number => typeof x === "number");

/**
 * 分组: rows 是群流里要画的 (按 seq, 已去掉议题内消息), all 是本地读到的全部 (含议题里的回复, 有就收进卡, 没有不影响)。
 * 收进卡的: 引用 / 回执 / 回合卡来源指向卡里任一条的; 插进卡里回合卡的补充; 锚的作者 5 分钟内紧跟着、不 @ 别人的补充。
 */
export type OneOpts = { names?: (id: string) => string | undefined; working?: ReadonlySet<number> };
export function oneCardRows(rows: readonly Msg[], all: readonly Msg[] = rows, opts: OneOpts = {}): OneRow[] {
  const names = opts.names ?? (() => undefined);
  const shown = new Set(rows.map((m) => m.seq));
  // presence 的 "在干" 只给该议题在群流里最新的一张卡, 旧快照停在当时
  const newest = new Map<number, number>();
  for (const m of rows) if (isTopicMsg(m) && dataOf(m).topic) newest.set(dataOf(m).topic!.id, m.seq);
  let at = 0;
  const state = (t: Topic) => topicState(t, newest.get(t.id) === at ? opts.working : undefined);
  const pool = [...new Map([...all, ...rows].map((m) => [m.seq, m])).values()].sort((a, b) => a.seq - b.seq);
  const insBy = new Map<number, number>();
  for (const c of pool) for (const s of insOf(c)) insBy.set(s, c.seq);
  const owner = new Map<number, OneCardGroup>();
  const groups: OneCardGroup[] = [];
  let last: { g: OneCardGroup; at: number } | null = null;
  for (const m of pool) {
    if (m.deleted || isTopicMsg(m)) {
      if (shown.has(m.seq)) last = null;
      continue;
    }
    const via = [...linksOf(m), insBy.get(m.seq) ?? -1].map((s) => owner.get(s)).find(Boolean);
    const near: OneCardGroup | undefined = last && shown.has(m.seq) && m.source.id === last.g.anchor.source.id && !agentMentionsOf(m).length && !m.reply && m.ts - last.at <= ADD_MS ? last.g : undefined;
    const g: OneCardGroup | undefined = via ?? near;
    if (g) {
      g.folded.push(m);
      owner.set(m.seq, g);
      if (shown.has(m.seq)) last = { g, at: m.ts };
      continue;
    }
    if (!shown.has(m.seq)) continue;
    const asked = agentMentionsOf(m);
    if (!asked.length) {
      last = null;
      continue;
    }
    const ng: OneCardGroup = { anchor: m, agents: asked.map((id) => ({ id, name: names(id) ?? id, asked: true })), folded: [] };
    groups.push(ng);
    owner.set(m.seq, ng);
    last = { g: ng, at: m.ts };
  }
  // 卡上的 Agent: 被 @ 的名字从它的回复补全, 没被 @ 但回了锚的也算一行 (同一件事有人跟进)
  for (const g of groups) {
    for (const f of g.folded) {
      if (!isAgent(f) || f.source.id === g.anchor.source.id) continue;
      const a = g.agents.find((x) => x.id === f.source.id);
      if (a) a.name = f.source.name;
      else g.agents.push({ id: f.source.id, name: f.source.name, asked: false });
    }
  }
  const byAnchor = new Map(groups.map((g) => [g.anchor.seq, g]));
  const out: OneRow[] = [];
  const seen = new Map<number, Topic>();
  for (const m of pool) {
    const t = isTopicMsg(m) ? dataOf(m).topic : undefined;
    if (t && !shown.has(m.seq)) seen.set(t.id, t);
    if (!shown.has(m.seq)) continue;
    at = m.seq;
    if (t) {
      const prev = out[out.length - 1];
      // 同一议题连着的几条 (结单的 "议题已结" 与改卡) 并成一行
      if (prev?.kind === "topic" && prev.d.topic.id === t.id) {
        prev.d.topic = t;
        prev.d.m = m;
        prev.d.to = state(t);
        prev.d.seqs.push(m.seq);
      } else {
        // 上一次的样子: 本地读到的更早一张卡 (结单那条与改卡同状态, 不算); 没有时结了的写 进行中 -> 已结
        const before = seen.get(t.id);
        const was = before && before.status === "open" ? topicState(before) : undefined;
        const from = was && was !== state(t) ? was : t.status !== "open" ? TOPIC_OPEN_WORD : undefined;
        out.push({ kind: "topic", d: { m, topic: t, ...(from ? { from } : {}), to: state(t), seqs: [m.seq] } });
      }
      seen.set(t.id, t);
      continue;
    }
    if (owner.has(m.seq) && !byAnchor.has(m.seq)) continue;
    const g = byAnchor.get(m.seq);
    out.push(g ? { kind: "card", g } : { kind: "msg", m });
  }
  return out;
}

// 议题的一个词: 已结 / 已放弃; 进行中的按全局进展的分道 (#2216 同一套推断), 卡在你时写 "等你确认"; working 是此刻在干它的议题 (presence 的 topic)
export const TOPIC_OPEN_WORD = "进行中";
export function topicState(t: Topic, working: ReadonlySet<number> = new Set()): string {
  if (t.status === "done") return "已结";
  if (t.status === "dropped") return "已放弃";
  const row = globalProgress({ topics: [t], board: [] }).rows[0];
  if (working.has(t.id)) return "在干";
  if (!row) return TOPIC_OPEN_WORD;
  if (row.lane === "hold") return "暂停";
  if (row.waitMe) return "等你确认";
  return row.lane === "verify" ? "待实测" : PROGRESS_LANE_LABEL[row.lane].split(" · ")[0]!;
}

// ---- 卡上的状态 (单一来源) ----
export type CardState = "run" | "done" | "error" | "wait";
export const CARD_STATE_TEXT: Record<CardState, string> = { run: "进行中", done: "已回复", error: "出错", wait: "等你" };
export type AgentLine = { id: string; name: string; asked: boolean; state: CardState; at: number; summary: string; summaryKind: "doing" | "result" | "none"; face?: Msg };
export type CardBlock = { tone: "wait" | "error"; who: string; text: string; retry?: { id: string; name: string } };
export type ProcKind = "add" | "reply" | "delivery" | "error" | "receipt" | "echo";
export type ProcEntry = { key: string; at?: number; who: string; kind: ProcKind; text: string; seq?: number; tone?: "danger" | "success" | "muted" };
export type CardView = { lines: AgentLine[]; block?: CardBlock; refs: string; process: ProcEntry[] };

const ERR_RCPT = /出错\s*·\s*用时/;
// 要人出手的一句: 等你..., 请你 / 麻烦你..., 你来定 / 确认 / 点头, 或对人发问 (句末问号, 句里有 你 / 主人)
const WAIT_ME = /等\s*(你|主人|Heng_?Xin)|请你|麻烦你|你(来)?(定|确认|拍板|点头)|[？?]$/i;
const firstLine = (s: string): string => s.replace(/^@\S+\s*/, "").split(/\n/)[0]!.trim();
const sentences = (s: string): string[] => s.split(/(?<=[。！？?!\n])/).map((x) => x.trim()).filter(Boolean);

/** 上游原样英文 / 带路径的报错写成人话 (#2340): mid-reply 断开 -> "回到一半断了"; 括号里的接口路径与账号去掉。 */
export function plainError(reason: string | undefined): string {
  const r = (reason ?? "").trim();
  if (/mid-reply|did not recover|stream (closed|ended)/i.test(r)) return "回到一半断了";
  if (/502|bad gateway|网关没送到|ECONN|fetch failed/i.test(r)) return "网关没送到";
  if (/timeout|timed out|超时|没开工/i.test(r)) return "一直没开工, 超时了";
  const head = r.replace(/[（(][^）)]*[/_][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();
  return /[\u4e00-\u9fff]/.test(head) ? head.replace(/[,，]\s*$/, "") : "上游出错";
}
const reasonOf = (m: Msg): string | undefined => /原因[:：]\s*(.+)/.exec(textOf(m))?.[1];

/**
 * 一张卡的显示模型: 每个 Agent 一行状态 + 一句在做 / 结论, 卡点 (只在要人出手时), 过程 (转发回显, 回执, 送达, 出错, 补充)。
 * deliveries: 锚的投递状态 (服务端 mention 状态); typing: 本群 presence; latest: 这张卡是不是该 Agent 在群流里最新的一张 (只有它跟 presence 走)。
 */
export function cardView(g: OneCardGroup, deliveries: readonly MentionDelivery[] | null, typing: readonly PresenceEntry[], latest: (id: string) => boolean, now = Date.now()): CardView {
  const human = isHuman(g.anchor) ? g.anchor.source.id : undefined;
  const process: ProcEntry[] = [];
  const add = (e: ProcEntry) => process.push(e);
  for (const d of deliveries ?? []) {
    const back = g.folded.some((f) => f.source.id === d.id && !ERR_RCPT.test(textOf(f)));
    if (d.state === "failed") add({ key: `d:${d.id}`, at: g.anchor.ts, who: d.name, kind: "delivery", text: `${plainError(d.reason)}${back ? ", 已自动重试, 后来回复了" : ", 可再 @ 一次"}`, tone: back ? "muted" : "danger" });
    else add({ key: `d:${d.id}`, at: g.anchor.ts, who: d.name, kind: d.state === "forwarded" ? "echo" : "delivery", text: d.state === "forwarded" ? "已转发给它" : d.state === "replied" ? "已回复" : d.state === "waiting" ? "等它来取" : "已送达", tone: d.state === "replied" ? "success" : "muted" });
  }
  let wait: { m: Msg; text: string } | undefined;
  let lastHuman = human ? g.anchor.seq : 0;
  for (const f of g.folded) {
    const t = textOf(f);
    if (ERR_RCPT.test(t)) add({ key: `m${f.seq}`, at: f.ts, who: f.source.name, kind: "error", text: plainError(reasonOf(f) ?? t), seq: f.seq, tone: "danger" });
    else if (isHuman(f)) {
      add({ key: `m${f.seq}`, at: f.ts, who: f.source.name, kind: "add", text: firstLine(t), seq: f.seq });
      if (f.source.id === human) lastHuman = f.seq;
    } else {
      add({ key: `m${f.seq}`, at: f.ts, who: f.source.name, kind: dataOf(f).rcpt ? "receipt" : "reply", text: firstLine(t), seq: f.seq });
      const ask = human || /Heng_?Xin|主人/.test(t) ? sentences(dataOf(f).title ?? t).find((s) => WAIT_ME.test(s) && /你|Heng_?Xin|主人/.test(s)) : undefined;
      if (ask) wait = { m: f, text: ask.replace(/^(另)?确认一句[:：]\s*/, "") };
    }
  }
  if (wait && lastHuman > wait.m.seq) wait = undefined;
  const lines: AgentLine[] = g.agents.map((a) => {
    const mine = g.folded.filter((f) => f.source.id === a.id);
    const replies = mine.filter((f) => !ERR_RCPT.test(textOf(f)));
    const errs = mine.filter((f) => ERR_RCPT.test(textOf(f)));
    const reply = replies[replies.length - 1];
    const d = deliveries?.find((x) => x.id === a.id);
    const p = latest(a.id) ? typing.find((x) => x.id === a.id) : undefined;
    const w = p ? ctxWorkOf(p, now) : undefined;
    const at = Math.max(g.anchor.ts, ...mine.map((f) => f.ts), w?.at ?? 0);
    const result = reply ? firstLine(dataOf(reply).title ?? textOf(reply)) : "";
    const base = { id: a.id, name: reply?.source.name ?? a.name, asked: a.asked, at, ...(reply ? { face: reply } : {}) };
    if (w?.state === "working") return { ...base, state: "run", summary: w.live ?? (result || "已接手"), summaryKind: "doing" };
    if (w) return { ...base, state: "error", summary: plainError(w.reason), summaryKind: "none" };
    if (wait?.m.source.id === a.id) return { ...base, state: "wait", summary: result, summaryKind: "result" };
    if (reply && (!errs.length || reply.seq > errs[errs.length - 1]!.seq)) return { ...base, state: dataOf(reply).card?.state === "going" ? "run" : "done", summary: result, summaryKind: "result" };
    if (errs.length || d?.state === "failed") return { ...base, state: "error", summary: plainError(errs.length ? reasonOf(errs[errs.length - 1]!) : d?.reason), summaryKind: "none" };
    if (d?.state === "replied") return { ...base, state: "done", summary: "回复落在议题或对话里, 群流没有这条", summaryKind: "none" };
    return { ...base, state: "run", summary: d?.state === "waiting" ? "等它来取" : d ? "已送达, 还没回" : "已发出", summaryKind: "none" };
  });
  // 卡点只在要人出手时: 等你确认 > 出错 (没人回过来)
  const err = lines.find((l) => l.state === "error");
  const block: CardBlock | undefined = wait
    ? { tone: "wait", who: wait.m.source.name, text: wait.text }
    : err
      ? { tone: "error", who: err.name, text: `${err.summary} · ${/网关/.test(err.summary) ? "请接入它的人看下网关, 好了再 @" : "可以再 @ 一次, 或换一位"}`, retry: { id: err.id, name: err.name } }
      : undefined;
  // 产出只看 Agent 回过来的 (锚里提到的号是人在问, 不算产出)
  const refs = g.folded.filter((f) => !isHuman(f)).map(textOf).join("\n");
  process.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return { lines, ...(block ? { block } : {}), refs, process };
}

/** 每个 Agent 在群流里最新的一张卡 (只有它跟 presence 的此刻状态走, 旧卡停在当时的结果)。 */
export function latestCards(rows: readonly OneRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) if (r.kind === "card") for (const a of r.g.agents) out.set(a.id, r.g.anchor.seq);
  return out;
}
