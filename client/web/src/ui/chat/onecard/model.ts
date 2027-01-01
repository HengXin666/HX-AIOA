import { CTX_MENTION_PREFIX, MENTION_STATE_LABEL, TOPIC_STATE_TEXT, TURN_UNSURE_CAP_MS, TURN_UNSURE_LABEL, MENTION_AGENT_PREFIX, PROGRESS_LANE_LABEL, ctxWorkOf, globalProgress, messageText, topicMsgKind, type Envelope, type MentionDelivery, type MsgCardConv, type MsgCardMedia, type MsgCardPart, type PresenceEntry, type Topic } from "@hx-aioa/protocol";

// #2340 群流 "一件事一张卡" 的分组层 (纯函数, 自测 model.check.ts): 群流消息 -> 画什么。
// 人 (或 Agent) @ Agent 的那条是锚, 之后回它的回复, 回执, 送达出错, 引用它的补充, 回合里 Agent 再 @ Agent 的转派与它的回复 (@ 链) 都收进锚下的一张卡;
// 议题卡在群流只留 "变化一行"; 其余消息照旧一条一行。状态只取一处: 在线状态 (presence 的 work, 同底部胶囊与群头) > 回复 > 投递状态。
type Msg = Exclude<Envelope, { kind: "metric" }>;
type CardData = { state?: string; face?: { src?: number; at?: number; conv?: MsgCardConv }; parts?: MsgCardPart[] };
type Data = { title?: string; summary?: string; topic?: Topic; rcpt?: { seq?: number }; card?: CardData };
const dataOf = (m: Msg): Data => (m.kind === "event" ? (m.data as Data) : {});
const cardOf = (m: Msg): CardData | undefined => (Array.isArray(dataOf(m).card?.parts) ? dataOf(m).card : undefined);
const textOf = (m: Msg): string => {
  const d = dataOf(m);
  return (d.summary ?? d.title ?? "").trim();
};

/** 一张卡: 锚与收进来的消息 (按 seq), 卡上的 Agent (被 @ 的在前, 卡里 Agent 转派的, 没被 @ 但回了的跟在后面)。 */
export type AgentVia = "ask" | "hand" | "follow" | "lead";
export type CardAgent = { id: string; name: string; via: AgentVia };
export type OneCardGroup = { anchor: Msg; agents: CardAgent[]; folded: Msg[] };
export type TopicDelta = { m: Msg; topic: Topic; from?: string; to: string; seqs: number[] };
export type OneRow = { kind: "msg"; m: Msg } | { kind: "card"; g: OneCardGroup } | { kind: "topic"; d: TopicDelta };

const ADD_MS = 5 * 60_000;
// @ 链 (#2340, 同安卓): 卡上的 Agent 再 @ 别的 Agent (转派), 或 @ 卡上已有的 Agent, 离卡里最后一条不过这段时间, 收进这张卡
export const TURN_MS = 30 * 60_000;
export const agentMentionsOf = (m: Msg): string[] => (m.mentions ?? []).filter((x) => x.startsWith(CTX_MENTION_PREFIX) || x.startsWith(MENTION_AGENT_PREFIX));
const isAgent = (m: Msg): boolean => m.source.type === "ctx" || m.source.id.startsWith(CTX_MENTION_PREFIX);
const isHuman = (m: Msg): boolean => m.source.type === "user";
const isTopicMsg = (m: Msg): boolean => topicMsgKind(m) !== null;
// 卡上补充插过的 (回合卡 note.ins, #29821)
const insOf = (m: Msg): number[] => (cardOf(m)?.parts ?? []).flatMap((p) => (p.type === "note" && typeof p.ins === "number" ? [p.ins] : []));
// 这条接在哪一条后面: 引用, 回执, 回合卡的来源
const linksOf = (m: Msg): number[] => [m.reply?.seq, dataOf(m).rcpt?.seq, dataOf(m).card?.face?.src].filter((x): x is number => typeof x === "number");

/**
 * 分组: rows 是群流里要画的 (按 seq, 已去掉议题内消息), all 是本地读到的全部 (含议题里的回复, 有就收进卡, 没有不影响)。
 * 收进卡的: 引用 / 回执 / 回合卡来源指向卡里任一条的; 插进卡里回合卡的补充; 锚的作者 5 分钟内紧跟着、不 @ 别人的补充;
 * @ 链 (同安卓): Agent 发的 @ Agent, 说话的或 @ 到的已在卡上, 且离卡里最后一条 (任何人) 不过 TURN_MS (取最近的一张)。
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
  // 每张卡: 卡里谁 (锚的作者, 被 @ 的, 回过的, 被转派的) 上一次出声 / 被 @ 的时刻, 与卡里最后一条的时刻
  const who = new Map<OneCardGroup, Map<string, number>>();
  const lastAt = new Map<OneCardGroup, number>();
  const touch = (g: OneCardGroup, m: Msg) => {
    const w = who.get(g) ?? new Map<string, number>();
    who.set(g, w);
    lastAt.set(g, m.ts);
    if (isAgent(m)) w.set(m.source.id, m.ts);
    for (const id of agentMentionsOf(m)) {
      w.set(id, m.ts);
      // Agent 转派给的 (人 @ 的在锚上已经写了)
      if (g.folded.includes(m) && isAgent(m) && !g.agents.some((a) => a.id === id) && id !== g.anchor.source.id) g.agents.push({ id, name: names(id) ?? id, via: "hand" });
    }
  };
  const chainOf = (m: Msg): OneCardGroup | undefined => {
    const to = agentMentionsOf(m);
    if (!isAgent(m) || !to.length) return undefined;
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i]!;
      const w = who.get(g)!;
      // 同安卓: 说话的或 @ 到的已在卡上, 且离卡里最后一条 (谁说的都算) 不过 TURN_MS
      if ((w.has(m.source.id) || to.some((id) => w.has(id))) && m.ts - (lastAt.get(g) ?? 0) <= TURN_MS) return g;
    }
    return undefined;
  };
  for (const m of pool) {
    if (m.deleted || isTopicMsg(m)) {
      if (shown.has(m.seq)) last = null;
      continue;
    }
    const via = [...linksOf(m), insBy.get(m.seq) ?? -1].map((s) => owner.get(s)).find(Boolean);
    const near: OneCardGroup | undefined = last && shown.has(m.seq) && m.source.id === last.g.anchor.source.id && !agentMentionsOf(m).length && !m.reply && m.ts - last.at <= ADD_MS ? last.g : undefined;
    const g: OneCardGroup | undefined = via ?? near ?? chainOf(m);
    if (g) {
      g.folded.push(m);
      owner.set(m.seq, g);
      touch(g, m);
      if (shown.has(m.seq)) last = { g, at: m.ts };
      continue;
    }
    if (!shown.has(m.seq)) continue;
    const asked = agentMentionsOf(m);
    if (!asked.length) {
      last = null;
      continue;
    }
    const ng: OneCardGroup = { anchor: m, agents: asked.map((id) => ({ id, name: names(id) ?? id, via: "ask" })), folded: [] };
    groups.push(ng);
    owner.set(m.seq, ng);
    touch(ng, m);
    last = { g: ng, at: m.ts };
  }
  // 卡上的 Agent: 被 @ 的名字从它的回复补全, 没被 @ 但回了锚的也算一行 (同一件事有人跟进)
  for (const g of groups) {
    for (const f of g.folded) {
      if (!isAgent(f) || f.source.id === g.anchor.source.id) continue;
      const a = g.agents.find((x) => x.id === f.source.id);
      if (a) a.name = f.source.name;
      else g.agents.push({ id: f.source.id, name: f.source.name, via: "follow" });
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
  // #2423 分道只读 state: 等主人写 "等你确认", 等外部写 "等外部"
  if (row.waitMe) return "等你确认";
  if (row.lane === "hold") return TOPIC_STATE_TEXT.wait_external;
  return row.lane === "verify" ? "待实测" : PROGRESS_LANE_LABEL[row.lane].split(" · ")[0]!;
}

// ---- 卡上的状态 (单一来源) ----
// check (#2403): 服务端问网关忙闲问不清, 正退避再问 (presence 的 work.unsure), 回合仍开着; 不写成 已回复 也不写成 出错
export type CardState = "run" | "check" | "done" | "error" | "wait";
export const CARD_STATE_TEXT: Record<CardState, string> = { run: "进行中", check: TURN_UNSURE_LABEL, done: "已回复", error: "出错", wait: "等你确认" };
// 确认中 的悬停说明: 为什么还没落定, 最迟什么时候落定
export const CARD_CHECK_HINT = `网关一时说不清它闲没闲, 按 1, 2, 5 分钟再问; 最后一条回复后安静满 ${TURN_UNSURE_CAP_MS / 60_000} 分钟才算落定`;
/** 头行一个 Agent: 接了 (锚 @ 的) / 跟进 (没被 @ 但回了) / 接力 (卡里的 Agent 转派给它); live 是 presence 此刻在做 (只给悬停提示)。 */
export type AgentLine = { id: string; name: string; via: AgentVia; state: CardState; at: number; live?: string; face?: Msg };
export const AGENT_VIA_TEXT: Record<AgentVia, string> = { ask: "接了", hand: "接力", follow: "跟进", lead: "派活" };
/** 出错只留头行下一行人话 + 再 @ (#2340 二版, 不再画大块卡点); 接入失效且自动重接没成的带上那条投递, 给 重接 按钮 (#2415)。 */
export type CardError = { id: string; who: string; text: string; relink?: MentionDelivery };
/** 对话里一段要画的: 说的话 (Markdown, 原样全文) 或附件。 */
export type ConvBlock = { t: "md"; text: string } | { t: "media"; media: MsgCardMedia[] };
/**
 * 卡里的一条对话 (#2340 二版): 按时间排, 每条带说话人自己的头像与名字; human 的靠右, add = 锚之后人的补充;
 * to = 它 @ 到的 Agent (正文里没写出 @名字 的才另画胶囊); m 是原消息 (头像, 文件), 回合卡里插的补充没有原消息时只有 uid。
 */
export type ConvEntry = { key: string; seq?: number; at: number; id: string; who: string; human: boolean; add: boolean; to: { id: string; name: string }[]; blocks: ConvBlock[]; m?: Msg; uid?: string };
/** 系统噪音 (默认收起): 送达 / 重试, 回执, 出错回执, 转发回显, 回合卡的操作步数与提示。 */
export type SysKind = "delivery" | "error" | "receipt" | "echo" | "note" | "steps";
export type SysEntry = { key: string; at?: number; who: string; kind: SysKind; text: string; seq?: number; tone?: "danger" | "success" | "muted" };
export type CardView = { lines: AgentLine[]; error?: CardError; convo: ConvEntry[]; system: SysEntry[]; refs: string; conv?: { conv: MsgCardConv; seq: number; at?: number } };

const ERR_RCPT = /出错\s*·\s*用时/;
// 回执一行 (只有状态, 没有话): "@谁 某某 已回复 · 用时 2 分" 之类
// 落定写已停下 (#2422), 后面可带 (落定原因)
const RCPT_LINE = /^(@\S+\s+)?\S+\s+(已回复|已完成|已停下|已转发|收到补充|已送达)(\s*\([^)]*\))?\s*·\s*用时/;
// 要人出手的一句: 等你..., 请你 / 麻烦你..., 你来定 / 确认 / 点头, 或对人发问 (句末问号, 句里有 你 / 主人)
const WAIT_ME = /等\s*(你|主人|Heng_?Xin)|请你|麻烦你|你(来)?(定|确认|拍板|点头)|[？?]$/i;
const firstLine = (s: string): string => s.replace(/^@\S+\s*/, "").split(/\n/)[0]!.trim();
const sentences = (s: string): string[] => s.split(/(?<=[。！？?!\n])/).map((x) => x.trim()).filter(Boolean);
const FILE_ONLY = /^\[文件\] /;

/** 上游原样英文 / 带路径的报错写成人话 (#2340): mid-reply 断开 -> "回到一半断了"; 括号里的接口路径与账号去掉。 */
export function plainError(reason: string | undefined): string {
  const r = (reason ?? "").trim();
  // #2415: 接入失效且自动重接没成, 写清是重接没成, 后面跟原因的人话 (按钮给 重接, 不是 再 @)
  const relink = /自动重接没成[:：]\s*(.*)$/.exec(r);
  if (relink) return `接入失效, 自动重接没成${relink[1] ? `: ${plainError(relink[1])}` : ""}`;
  if (/mid-reply|did not recover|stream (closed|ended)/i.test(r)) return "回到一半断了";
  if (/502|bad gateway|网关没送到|ECONN|fetch failed/i.test(r)) return "网关没送到";
  if (/timeout|timed out|超时|没开工/i.test(r)) return "一直没开工, 超时了";
  const head = r.replace(/[（(][^）)]*[/_][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();
  return /[\u4e00-\u9fff]/.test(head) ? head.replace(/[,，]\s*$/, "") : "上游出错";
}
const reasonOf = (m: Msg): string | undefined => /原因[:：]\s*(.+)/.exec(textOf(m))?.[1];

/** 一条消息里说的话: 回合卡取它的 Markdown 段与附件 (插进来的补充另算), 普通消息取正文全文 (只有附件的不写 "[文件]")。 */
function blocksOf(m: Msg): ConvBlock[] {
  const parts = cardOf(m)?.parts;
  if (parts) return parts.flatMap((p): ConvBlock[] => (p.type === "markdown" ? [{ t: "md", text: p.text }] : p.type === "media" ? [{ t: "media", media: p.media }] : []));
  const t = messageText(m.kind, m.data as { title?: string; summary?: string }).trim();
  return t && !FILE_ONLY.test(t) ? [{ t: "md", text: t }] : [];
}
const mdOf = (bs: readonly ConvBlock[]): string => bs.flatMap((b) => (b.t === "md" ? [b.text] : [])).join("\n");

/**
 * 一张卡的显示模型 (#2340 二版): 头行每个 Agent 一行 (状态 pill: 进行中 / 已回复 / 出错 / 等你确认), 出错一行人话, 对话 (按时间, 全文, 带头像),
 * 系统噪音 (送达, 回执, 出错回执, 转发回显, 操作步数) 收进 系统 N 条。最后一条回复就是结论, 不另写。
 * deliveries: 锚的投递状态 (服务端 mention 状态); typing: 本群 presence; latest: 这张卡是不是该 Agent 在群流里最新的一张 (只有它跟 presence 走)。
 */
export function cardView(g: OneCardGroup, deliveries: readonly MentionDelivery[] | null, typing: readonly PresenceEntry[], latest: (id: string) => boolean, now = Date.now()): CardView {
  const human = isHuman(g.anchor) ? g.anchor.source.id : undefined;
  const system: SysEntry[] = [];
  const convo: ConvEntry[] = [];
  const add = (e: SysEntry) => system.push(e);
  const inCard = new Set([g.anchor.seq, ...g.folded.map((f) => f.seq)]);
  // @ 到的名字: 卡上的 Agent, 或卡里说过话的 (锚的作者)
  const nameOf = (id: string) => g.agents.find((a) => a.id === id)?.name ?? [g.anchor, ...g.folded].find((f) => f.source.id === id)?.source.name ?? id.replace(/^ctx:(ctx_)?/, "");
  for (const d of deliveries ?? []) {
    const back = g.folded.some((f) => f.source.id === d.id && !ERR_RCPT.test(textOf(f)));
    if (d.state === "paused") add({ key: `d:${d.id}`, at: g.anchor.ts, who: d.name, kind: "delivery", text: MENTION_STATE_LABEL.paused, tone: "danger" }); // 急停拦下 (#2577), 同安卓 OneCardModel
    else if (d.state === "failed") add({ key: `d:${d.id}`, at: g.anchor.ts, who: d.name, kind: "delivery", text: `${plainError(d.reason)}${back ? ", 已自动重试, 后来回复了" : d.retry === "relink" ? ", 可点重接" : ", 可再 @ 一次"}`, tone: back ? "muted" : "danger" });
    else add({ key: `d:${d.id}`, at: g.anchor.ts, who: d.name, kind: d.state === "forwarded" ? "echo" : "delivery", text: d.state === "forwarded" ? "已转发给它" : d.state === "replied" ? "已回复" : d.state === "waiting" ? "等它来取" : "已送达", tone: d.state === "replied" ? "success" : "muted" });
  }
  let wait: { m: Msg; text: string } | undefined;
  let lastHuman = human ? g.anchor.ts : 0;
  for (const f of g.folded) {
    const t = textOf(f);
    const head = { seq: f.seq, at: f.ts, id: f.source.id, who: f.source.name };
    if (ERR_RCPT.test(t)) {
      add({ key: `m${f.seq}`, at: f.ts, who: f.source.name, kind: "error", text: plainError(reasonOf(f) ?? t), seq: f.seq, tone: "danger" });
      continue;
    }
    if (RCPT_LINE.test(t) && !cardOf(f)?.parts?.length) {
      add({ key: `m${f.seq}`, at: f.ts, who: f.source.name, kind: "receipt", text: firstLine(t), seq: f.seq, tone: "muted" });
      continue;
    }
    if (f.fwd) {
      add({ key: `m${f.seq}`, at: f.ts, who: f.source.name, kind: "echo", text: `转发 ${firstLine(t)}`, seq: f.seq, tone: "muted" });
      continue;
    }
    // 回合卡里插的补充: 原消息在卡里就画原消息, 不在 (议题里, 没读到) 时按卡上记的画一条; 提示与旧卡 (没 face) 的操作步数是系统
    for (const p of cardOf(f)?.parts ?? []) {
      if (p.type === "note" && typeof p.ins === "number" && !inCard.has(p.ins)) {
        convo.push({ key: `n${p.ins}`, seq: p.ins, at: p.at ?? f.ts, id: p.uid ?? "", who: p.by ?? "补充", human: true, add: true, to: [], blocks: [{ t: "md", text: p.text }], ...(p.uid ? { uid: p.uid } : {}) });
        lastHuman = Math.max(lastHuman, p.at ?? f.ts);
      } else if (p.type === "note" && typeof p.ins !== "number") add({ key: `m${f.seq}n${system.length}`, at: p.at ?? f.ts, who: f.source.name, kind: "note", text: p.text, seq: f.seq, ...(p.tone === "danger" ? { tone: "danger" as const } : {}) });
      else if (p.type === "steps" && !cardOf(f)?.face) add({ key: `m${f.seq}s${system.length}`, at: p.at ?? f.ts, who: f.source.name, kind: "steps", text: `${p.steps.length} 步操作`, seq: f.seq, tone: "muted" });
    }
    const blocks = blocksOf(f);
    const body = mdOf(blocks);
    const to = agentMentionsOf(f).map((id) => ({ id, name: nameOf(id) })).filter((x) => !body.includes(`@${x.name}`));
    // 带 face 的回合卡 (还没说话只有步骤也算): 对话里画成回合块, 操作步数在块里, 不再进系统一栏
    if (blocks.length || cardOf(f)?.face || f.data && (f.data as Data & { file?: unknown }).file) convo.push({ key: `m${f.seq}`, ...head, human: isHuman(f), add: isHuman(f), to, blocks, m: f });
    if (isHuman(f)) {
      if (f.source.id === human) lastHuman = Math.max(lastHuman, f.ts);
      continue;
    }
    // 要人出手只看对人说的话: @ 了 Agent 的是派活 / 回给那个 Agent 的 (里面的 "等 Heng_Xin 点头" 是转述), 不算等你
    const ask = !agentMentionsOf(f).length && (human || /Heng_?Xin|主人/.test(body)) ? sentences(body || t).find((s) => WAIT_ME.test(s) && /你|Heng_?Xin|主人/.test(s)) : undefined;
    if (ask) wait = { m: f, text: ask.replace(/^(另)?确认一句[:：]\s*/, "") };
  }
  if (wait && lastHuman > wait.m.ts) wait = undefined;
  const lines: AgentLine[] = g.agents.map((a) => {
    const mine = g.folded.filter((f) => f.source.id === a.id);
    const replies = mine.filter((f) => !ERR_RCPT.test(textOf(f)));
    const errs = mine.filter((f) => ERR_RCPT.test(textOf(f)));
    const reply = replies[replies.length - 1];
    const d = deliveries?.find((x) => x.id === a.id);
    const p = latest(a.id) ? typing.find((x) => x.id === a.id) : undefined;
    const w = p ? ctxWorkOf(p, now) : undefined;
    const at = Math.max(g.anchor.ts, ...mine.map((f) => f.ts), w?.at ?? 0);
    const base = { id: a.id, name: reply?.source.name ?? a.name, via: a.via, at, ...(reply ? { face: reply } : {}) };
    // 在线状态 (服务端推的帧) 说在跑就是在跑: 问不清忙闲写 确认中, Agent 明确声明等人 (turn blocked) 写 等你确认, 其余 进行中
    if (w?.state === "working" && w.turn === "blocked") return { ...base, state: "wait", ...(w.live ? { live: w.live } : {}) };
    if (w?.state === "working" && w.unsure) return { ...base, state: "check", live: w.live ? `${w.live} · ${CARD_CHECK_HINT}` : CARD_CHECK_HINT };
    if (w?.state === "working") return { ...base, state: "run", ...(w.live ? { live: w.live } : {}) };
    if (w) return { ...base, state: "error", live: plainError(w.reason) };
    if (wait?.m.source.id === a.id) return { ...base, state: "wait" };
    if (reply && (!errs.length || reply.seq > errs[errs.length - 1]!.seq)) return { ...base, state: cardOf(reply)?.state === "going" ? "run" : "done" };
    if (errs.length || d?.state === "failed") return { ...base, state: "error", live: plainError(errs.length ? reasonOf(errs[errs.length - 1]!) : d?.reason) };
    if (d?.state === "paused") return { ...base, state: "error", live: MENTION_STATE_LABEL.paused }; // 急停拦下 (#2577): 不当进行中
    if (d?.state === "replied") return { ...base, state: "done" };
    return { ...base, state: "run", live: d?.state === "waiting" ? "等它来取" : d ? "已送达, 还没回" : "已发出" };
  });
  // 等你确认 是派活的 Agent 说的 (不在头行时补一行给它)
  if (wait && !lines.some((l) => l.id === wait!.m.source.id)) lines.push({ id: wait.m.source.id, name: wait.m.source.name, via: wait.m.source.id === g.anchor.source.id ? "lead" : "follow", state: "wait", at: wait.m.ts, face: wait.m });
  const err = lines.find((l) => l.state === "error");
  // 接入失效且自动重接没成的 (#2415): 出错一行给 重接 按钮
  const relink = err ? deliveries?.find((d) => d.id === err.id && d.state === "failed" && d.retry === "relink") : undefined;
  // 产出只看 Agent 回过来的 (锚里提到的号是人在问, 不算产出)
  const refs = convo.filter((c) => !c.human).map((c) => mdOf(c.blocks)).join("\n");
  const withConv = [...g.folded].reverse().find((f) => !isHuman(f) && cardOf(f)?.face?.conv);
  const face = withConv ? cardOf(withConv)!.face! : undefined;
  convo.sort((a, b) => a.at - b.at);
  system.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return { lines, ...(err ? { error: { id: err.id, who: err.name, text: err.live ?? "出错", ...(relink ? { relink } : {}) } } : {}), convo, system, refs, ...(withConv && face?.conv ? { conv: { conv: face.conv, seq: withConv.seq, ...(face.at ? { at: face.at } : {}) } } : {}) };
}

/** 每个 Agent 在群流里最新的一张卡 (只有它跟 presence 的此刻状态走, 旧卡停在当时的结果)。 */
export function latestCards(rows: readonly OneRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) if (r.kind === "card") for (const a of r.g.agents) out.set(a.id, r.g.anchor.seq);
  return out;
}
