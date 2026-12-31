import RUN_FX from "../../../../../protocol/fixtures/msg-card/run.json";
import FOLD_FX from "../../../../../protocol/fixtures/run-fold/run.json";
import DIGEST_FX from "../../../../../protocol/fixtures/run-fold/digest.json";
import STREAM_FX from "../../../../../protocol/fixtures/run-fold/stream.json";
import { appearance } from "../../core/appearance";

// 回合块与讨论块 (切点 ui.chat.turn.run, ui.chat.message.fold-into-card) 的截图假数据, 给 ?chatmock&run=<场景> 用, 全部来自协议样例:
//   queued / going / ask / insert / done / error / split / dispatch / legacy: protocol/fixtures/msg-card/run.json 同名一张 (回合块的各状态)
//   fold / fold-ask / fold-live: protocol/fixtures/run-fold/run.json 前三条 (一回合多条: 落定, 等批准, 写回复中)
//   digest: digest.json 第 5 条 (表格 + 日志 + 代码) 当一回合的答案, 看长答案摘要
//   disc: stream.json "场景 discuss @ done" (Hark 与 Mmai 接力, 林插话, 两条 @我), 默认收起, 点开看全部
//   &flow=event 群流用逐条排法 (回合块画在消息气泡里, 讨论块只在这种排法); 不带是默认的 一件事一张卡 (回合块画在卡的对话里)
type Who = { id: string; name: string; type?: string; kind?: string; mode?: string };
type Ev = (who: Who, title: string, at: number, extra?: Record<string, unknown>) => { id: string; seq: number; ts: number; [k: string]: unknown };
type Card = { state: string; parts: unknown[]; face?: Record<string, unknown>; [k: string]: unknown };
const MIN = 60_000;
const STAMPS = new Set(["at", "upd", "liveAt", "end"]);
const HARK: Who = { id: "ctx:ctx_hark", name: "Hark", type: "ctx", kind: "cloud-user", mode: "bridge" };
const MMAI: Who = { id: "ctx:ctx_mmai", name: "Mmai", type: "ctx", kind: "cloud-user", mode: "bridge" };
const FOLD = ["fold", "fold-ask", "fold-live"];
const STATE: Record<string, { label: string; tone: string }> = { going: { label: "工作中", tone: "primary" }, done: { label: "已完成", tone: "success" }, error: { label: "出错", tone: "danger" } };
const CONV = { grant: "ctx_hark", gateway: "gw", accountId: "acc", projectId: "p1" };

/** 样例里的时间是一次真实回合, 平移到 "现在" 之前 ago 分钟开张; 缺的 face 字段补齐 (run-fold 样例只给 at / end / live)。 */
function shift(card: Card, title: string, open: number): Card {
  const at = Number(card.face?.at ?? 0);
  const out = JSON.parse(JSON.stringify(card), (k, v) => (STAMPS.has(k) && typeof v === "number" ? open + (v - at) : v)) as Card;
  out.face = { title, state: STATE[card.state], series: 0, facts: [], conv: CONV, ...out.face };
  return out;
}

const pick = <T extends { name: string }>(list: unknown, name: string): T => (list as T[]).find((x) => x.name === name)!;

function cardOf(name: string): { card: Card; title: string } | null {
  const run = (RUN_FX as { name: string; card: Card }[]).find((x) => x.name === name);
  if (run) return { card: run.card, title: String(run.card.face?.title ?? "") };
  const i = FOLD.indexOf(name);
  if (i >= 0) return { card: (FOLD_FX as { card: Card }[])[i]!.card, title: "看下 bridge-watch 为什么回合卡偶尔停在工作中, 给个修法" };
  if (name !== "digest") return null;
  const md = pick<{ name: string; md: string }>(DIGEST_FX, "表格 + 日志 + 代码").md;
  const steps = [{ name: "read_file", status: "done", summary: "android/ui/chat/MsgCardView.kt", at: 60_000 }, { name: "bash", status: "done", summary: "./gradlew :app:benchmark", at: 240_000 }];
  return { title: "安卓聊天页打开有回合卡的群会卡一下, 查原因给方案", card: { state: "done", parts: [{ type: "markdown", text: "收到, 我先抓一份帧耗时。", at: 30_000 }, { type: "steps", steps, at: 60_000 }, { type: "markdown", text: md, at: 600_000 }], face: { at: 0, end: 640_000 } } };
}

const DISC_TEXT: Record<number, string> = {
  1: "昨晚回合卡又有一张挂着工作中",
  2: "@Hark @Mmai 这周要不要把云 Agent 消息版式默认改成 原位定位? 你们俩对一下, 给我结论",
  3: "我倾向保持 顶到最新: 原位定位在长回合里会让答案离输入框很远。@Mmai 安卓那边跳动的问题修了吗?",
  4: "还没修完: 回合卡测高没有稳定 key, 原位定位时更新会整列重排, 小屏上看得出跳动。",
  5: "那就先不改默认。@Mmai 你估一下修跳动要多久, 我们再决定要不要排进这周。",
  6: "@Hark 插一句, 主人在 #1777 说过 默认用推荐的那版, 推荐的就是顶到最新",
  7: "能修, 约 1 天:\n- 回合卡项用 turn id 作 key, 预留高度\n- 更新走 animateItem, 不整列重排\n- 小屏 MovedHint 改成一行\n\n@HX 要不要排进这周?",
  8: "## 结论: 默认保持 顶到最新 (与 #1777 一致), 这周不改\n- 原位定位保留为选项, Mmai 修完跳动后再评估。\n- 需要 @HX 决定: 跳动修好之前, 设置里的预览要不要先加一句 可能跳动。\n- 风险: 小屏用户切到原位定位时仍会看到跳动。",
  9: "@Hark 好, 先加提示, 跳动排下周",
  10: "改好了, 预览下面加了 原位定位在安卓上可能跳动, 修复中, 提在 #2301。",
};

/** &run=disc: 讨论样例逐条搬成群消息 (seq 重新编号, 引用与 @ 跟着换), Agent 的每条是落定的回合卡 (答案就是那段话)。 */
function discMessages(ev: Ev, now: number, me: Who, lin: Who): ReturnType<Ev>[] {
  type M = { seq: number; ts: number; from: string; mine: boolean; mentions?: string[]; replySeq?: number; hop?: number; turn?: boolean; end?: number };
  const fx = pick<{ name: string; msgs: M[] }>(STREAM_FX, "场景 discuss @ done");
  const last = fx.msgs.at(-1)!.ts;
  const whoOf = (id: string): Who => (id === "ctx:Hark" ? HARK : id === "ctx:Mmai" ? MMAI : id === "林" ? lin : id === "恒心" ? me : { id: "user:u_aj", name: "阿杰" });
  const at = new Map<number, ReturnType<Ev>>();
  const out: ReturnType<Ev>[] = [];
  for (const m of fx.msgs) {
    const who = whoOf(m.from);
    const text = DISC_TEXT[m.seq] ?? "";
    const ago = (last - m.ts) / MIN + 2;
    const up = m.replySeq !== undefined ? at.get(m.replySeq) : undefined;
    const reply = up ? { reply: { seq: up.seq, id: up.id, src: String((up.source as Who).name), text: DISC_TEXT[m.replySeq!]!.slice(0, 80) } } : {};
    const mentions = (m.mentions ?? []).map((x) => whoOf(x).id.replace(/^user:/, ""));
    const extra: Record<string, unknown> = { ...reply, ...(mentions.length ? { mentions } : {}), ...(m.hop ? { hop: m.hop } : {}) };
    if (m.turn) {
      const open = now - ago * MIN;
      const took = (m.end ?? m.ts) - m.ts;
      extra.data = { title: text.split("\n")[0], severity: "info", card: { state: "done", parts: [{ type: "steps", steps: [{ name: "read_file", status: "done", summary: "protocol/src/v1/turn-layout.ts", at: open + 20_000 }], at: open + 20_000 }, { type: "markdown", text, at: open + took }], face: { title: text.slice(0, 40), state: STATE.done, series: 0, facts: [], at: open, end: open + took } } };
    }
    const e = ev(who, text, ago, extra);
    at.set(m.seq, e);
    out.push(e);
  }
  return out;
}

// &run=all: 下面这些场景依次排在一页里 (截图一次加载截完), 每个场景的 @ 与卡的 seq 记在 window.__runScenes
const ALL = ["done", "error", "fold", "digest", "queued", "going", "insert", "ask", "fold-live"];
const ALL_GAP = 8;

function turn(ev: Ev, me: Who, name: string, now: number, ago: number): ReturnType<Ev>[] {
  const x = cardOf(name);
  if (!x) return [];
  const card = shift(x.card, x.title.slice(0, 60), now - ago * MIN);
  const said = `@Hark ${x.title}`;
  const ask = ev(me, said, ago + 0.5, { mentions: [HARK.id] });
  const reply = ev(HARK, x.title, ago, { data: { title: x.title, severity: "info", card }, reply: { seq: ask.seq, id: ask.id, src: me.name, text: said } });
  const w = globalThis as { __runScenes?: Record<string, { ask: number; card: number }> };
  (w.__runScenes ??= {})[name] = { ask: ask.seq, card: reply.seq };
  return [ask, reply];
}

export function runScenario({ q, ev, now, me, lin }: { q: URLSearchParams; ev: Ev; now: number; me?: Who; lin: Who }): ReturnType<Ev>[] {
  const name = q.get("run");
  if (name === null || !me) return [];
  if (q.get("flow") === "event") appearance.set({ chatFlow: "event" });
  if (name === "disc") return discMessages(ev, now, me, lin);
  if (name !== "all") return turn(ev, me, name || "going", now, 3);
  return [...ALL.flatMap((n, i) => turn(ev, me, n, now, (ALL.length - i) * ALL_GAP + 30)), ...discMessages(ev, now, me, lin)];
}
