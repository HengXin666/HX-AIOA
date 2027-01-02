import { turnTook } from "./chat-ext";
import { CTX_MENTION_PREFIX } from "./ctx";
import type { ConvMsg, ConvSrc } from "./msg-conv";

// 群流里的多条 Agent 消息 (切点 ui.chat.message.fold-into-card 的扩展, 由 chatConvs 合并): CLI 连发收成一块, 巡群报告回指它处理掉的消息, Agent 之间的往来收成讨论块
// CLI 直发: 同一 Agent 相邻两条隔这么久以内, 中间没别人说话, 至少几条才收成一块
export const RUN_BURST_GAP_MS = 3 * 60_000;
export const RUN_BURST_MIN = 3;
// 讨论: 安静这么久算结束; 至少几条 Agent 消息; 接力深度 (hop) 至少到几才收 (主人定的稳妥门槛: 只收 Agent 之间真接力过的, 一问一答不收)
export const DISCUSS_QUIET_MS = 15 * 60_000;
export const DISCUSS_MIN_AGENT = 3;
export const DISCUSS_MIN_HOP = 2;
// 引用链最多往上走几层找根
const ROOT_MAX = 20;

export type RunBurst = { from: string; seqs: number[] };
// 讨论块: 锚在 seqs[0]; root 是开窗的那条 @ 了多个 Agent 的人话; start / end 是首条时间与最后动静; last 是最后一条 Agent 消息;
// atMe 是 @ 了我的 Agent 消息; shown 是收起时露出的几条 (人话, @我 的, 最后一条 Agent 消息, 最后一条还在写时连同上一条写完的)
export type RunDiscussion = { root: number | null; seqs: number[]; agents: string[]; people: string[]; nAgent: number; start: number; end: number; last: number; live: boolean; atMe: number[]; shown: number[] };
export type RunStreams = { bursts: Map<number, RunBurst>; discussions: Map<number, RunDiscussion>; handled: Map<number, number> };
export type RunStreamOpt = { isBridge: (id: string) => boolean; me?: string };

const isCtx = (id: string) => id.startsWith(CTX_MENTION_PREFIX);
/** 消息来源: 服务端盖的 src 优先; 没有时外接 Agent 按是否桥接分 bridge / cli, 其余算人。 */
export const convSrc = (m: Pick<ConvMsg, "src" | "from" | "covers">, isBridge: (id: string) => boolean): ConvSrc =>
  m.src ?? (m.covers?.length ? "patrol" : isCtx(m.from) ? (isBridge(m.from) ? "bridge" : "cli") : "human");
const endOf = (m: ConvMsg) => Math.max(m.ts, m.end ?? 0);

type Win = { root: number | null; seqs: number[]; agents: Set<string>; last: number };

function windows(list: readonly ConvMsg[], get: (s: number) => ConvMsg | undefined, agent: (m: ConvMsg) => boolean): Win[] {
  const ids = new Set(list.filter(agent).map((m) => m.from));
  const atAgents = (m: ConvMsg) => [...new Set(m.mentions ?? [])].filter((x) => ids.has(x));
  const rootOf = (m: ConvMsg) => {
    let cur = m;
    for (let i = 0; cur.replySeq !== undefined && i < ROOT_MAX; i++) {
      const up = get(cur.replySeq);
      if (!up) break;
      cur = up;
    }
    return cur;
  };
  const out: Win[] = [];
  let w: Win | null = null;
  const close = () => (w && out.push(w), (w = null));
  for (const m of list) {
    if (agent(m)) {
      const rep = m.replySeq !== undefined ? get(m.replySeq) : undefined;
      const peers = new Set([...atAgents(m).filter((x) => x !== m.from), ...(rep && agent(rep) && rep.from !== m.from ? [rep.from] : [])]);
      const root = m.replySeq !== undefined ? rootOf(m) : undefined;
      const fresh = !!w && m.ts - w.last <= DISCUSS_QUIET_MS;
      if (w && fresh) {
        const quoted = m.replySeq !== undefined && (w.seqs.includes(m.replySeq) || m.replySeq === w.root);
        const again = w.agents.has(m.from) && m.replySeq === undefined && m.ts - w.last <= RUN_BURST_GAP_MS;
        if (quoted || again || [...peers].some((p) => w!.agents.has(p))) {
          w.seqs.push(m.seq);
          [m.from, ...peers].forEach((p) => w!.agents.add(p));
          w.last = m.ts;
          continue;
        }
      }
      const multiRoot = !!root && root.seq !== m.seq && !agent(root) && atAgents(root).length >= 2;
      if (peers.size || multiRoot) {
        close();
        w = { root: root && !agent(root) ? root.seq : null, seqs: [m.seq], agents: new Set([m.from, ...peers, ...(multiRoot ? atAgents(root!) : [])]), last: m.ts };
        // 它回应的那条 Agent 消息也拉进窗口 (Mmai 先说, Hark 引用 Mmai)
        if (rep && agent(rep) && rep.from !== m.from && m.ts - rep.ts <= DISCUSS_QUIET_MS && !out.some((d) => d.seqs.includes(rep.seq))) w.seqs.unshift(rep.seq);
      } else if (w && !fresh) close();
      continue;
    }
    if (!w) continue;
    // 我的消息是边界, 永远在主流原位; 无关的人话也关窗 (主流严格按时间)
    if (m.mine) close();
    else if (((m.replySeq !== undefined && w.seqs.includes(m.replySeq)) || atAgents(m).some((a) => w!.agents.has(a))) && m.ts - w.last <= DISCUSS_QUIET_MS) (w.seqs.push(m.seq), (w.last = m.ts));
    else close();
  }
  close();
  return out;
}

/** 收起的讨论露哪几条: 人话, @我 的 Agent 消息, 最后一条 Agent 消息 (结论); 最后一条还在写时连同它之前最近一条写完的 Agent 消息。 */
export function discussShown(ms: readonly ConvMsg[], agent: (m: ConvMsg) => boolean, atMe: readonly number[]): number[] {
  const ag = ms.filter(agent);
  const last = ag.at(-1);
  const prev = last?.going ? [...ag].reverse().find((x) => x !== last && !x.going) : undefined;
  return ms.filter((m) => !agent(m) || atMe.includes(m.seq) || m.seq === last?.seq || m.seq === prev?.seq).map((m) => m.seq);
}

/**
 * 群流的多条 Agent 消息 (纯函数, 主流仍严格按 seq, 块锚在首条的位置):
 * - discussions: 2 个以上发言者 (至少 1 个 Agent) 围着同一个根 DISCUSS_QUIET_MS 内来回, Agent 消息不少于 DISCUSS_MIN_AGENT 条且接力深度到 DISCUSS_MIN_HOP;
 * - bursts: 非桥接 Agent (CLI 直发) RUN_BURST_GAP_MS 内连发不少于 RUN_BURST_MIN 条, 中间没别人说话;
 * - handled: 被巡群报告 covers 处理掉的消息 -> 那条报告。
 */
export function runStreams(list: readonly ConvMsg[], opt: RunStreamOpt): RunStreams {
  const sorted = [...list].filter((m) => !m.deleted).sort((a, b) => a.seq - b.seq);
  const by = new Map(sorted.map((m) => [m.seq, m]));
  const get = (s: number) => by.get(s);
  const src = new Map(sorted.map((m) => [m.seq, convSrc(m, opt.isBridge)]));
  const agent = (m: ConvMsg) => src.get(m.seq) !== "human";
  const discussions = new Map<number, RunDiscussion>();
  const inDisc = new Set<number>();
  for (const w of windows(sorted, get, agent)) {
    const ms = [...new Set(w.seqs)].sort((a, b) => a - b).map((s) => get(s)!);
    const ag = ms.filter(agent);
    const hop = Math.max(0, ...ag.map((m) => m.hop ?? 0));
    if (ag.length < DISCUSS_MIN_AGENT || new Set(ms.map((m) => m.from)).size < 2 || hop < DISCUSS_MIN_HOP) continue;
    const atMe = ag.filter((m) => m.atMe ?? (!!opt.me && !!m.mentions?.includes(opt.me))).map((m) => m.seq);
    const agents = [...new Set(ag.map((m) => m.from))];
    const people = [...new Set(ms.filter((m) => !agent(m)).map((m) => m.from))];
    const d: RunDiscussion = { root: w.root, seqs: ms.map((m) => m.seq), agents, people, nAgent: ag.length, start: ms[0]!.ts, end: endOf(ms.at(-1)!), last: ag.at(-1)!.seq, live: ag.some((m) => !!m.going), atMe, shown: discussShown(ms, agent, atMe) };
    discussions.set(d.seqs[0]!, d);
    d.seqs.forEach((s) => inDisc.add(s));
  }
  const bursts = new Map<number, RunBurst>();
  for (let i = 0; i < sorted.length; i++) {
    const m = sorted[i]!;
    if (src.get(m.seq) !== "cli" || inDisc.has(m.seq)) continue;
    let j = i;
    for (let n = sorted[j + 1]; n && n.from === m.from && src.get(n.seq) === "cli" && !inDisc.has(n.seq) && n.ts - sorted[j]!.ts <= RUN_BURST_GAP_MS; n = sorted[j + 1]) j++;
    if (j - i + 1 >= RUN_BURST_MIN) bursts.set(m.seq, { from: m.from, seqs: sorted.slice(i, j + 1).map((x) => x.seq) });
    i = j;
  }
  const handled = new Map<number, number>();
  for (const m of sorted) if (src.get(m.seq) === "patrol") for (const s of m.covers ?? []) if (by.has(s)) handled.set(s, m.seq);
  return { bursts, discussions, handled };
}

/** 讨论块标题: "Hark 与 Mmai 讨论了 6 条 · 12 分 5 秒", 3 个以上 Agent 写 "Hark, Mmai 等 3 个 Agent", 进行中 "... 正在讨论 · 5 条"。 */
export function discussLine(d: Pick<RunDiscussion, "agents" | "seqs" | "start" | "end" | "live">, nameOf: (id: string) => string = (id) => id): string {
  const names = d.agents.map(nameOf);
  const who = names.length <= 2 ? names.join(" 与 ") : `${names.slice(0, 2).join(", ")} 等 ${names.length} 个 Agent`;
  const dur = d.end - d.start;
  return d.live ? `${who} 正在讨论 · ${d.seqs.length} 条` : `${who} 讨论了 ${d.seqs.length} 条${dur >= 60_000 ? ` · ${turnTook(dur)}` : ""}`;
}
