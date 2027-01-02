// 回合块与讨论块自测 (切点 ui.chat.turn.run, ui.chat.message.fold-into-card): node --import tsx client/web/src/ui/chat/run-block.check.tsx
// 读协议样例 msg-card/run.json (回合块各状态), run-fold/{run,digest,stream}.json (一回合多条, 长答案摘要, 讨论), QQ 与时间线两种排法各画一遍
import { chatConvs, discussLine, runHidden, TURN_ASK_TEXT, TURN_OFFLINE_NOTE, TURN_SETTLE_CAUSE_LABEL, type ConvMsg, type MsgCard, type TurnSettleCause } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import RUN from "../../../../../protocol/fixtures/msg-card/run.json";
import FOLD from "../../../../../protocol/fixtures/run-fold/run.json";
import DIGEST from "../../../../../protocol/fixtures/run-fold/digest.json";
import STREAM from "../../../../../protocol/fixtures/run-fold/stream.json";

const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
const { MsgCardView } = await import("./MsgCard");
const { RunStatus } = await import("./RunBlock");
const { runBlock } = await import("./run-block");
const { withDiscussions, DISC_KEY } = await import("./BridgeConv");
const { discussLayout } = await import("./DiscussBlock");
const { BubbleView } = await import("./onecard/Convo");
const { appearance } = await import("../../core/appearance");

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const count = (h: string, slot: string) => (h.match(new RegExp(`data-slot="${slot}"`, "g")) ?? []).length;
const FACE = { title: "t", state: { label: "工作中", tone: "primary" }, series: 0, facts: [], conv: { grant: "ctx_1", gateway: "gw", accountId: "acc", projectId: "p1" } };
type RunFx = { name: string; card: MsgCard; view: { phase: string; status: string; live: string; hidden: number; summary: string; collapsed: boolean; lines: unknown[] } };
type FoldFx = { name: string; card: MsgCard; expect: { lines: string[]; answer?: { gap: string; streaming: boolean } | null; tail: string[]; summary: string } };
const withFace = (c: MsgCard): MsgCard => ({ ...c, face: { ...FACE, ...c.face } as MsgCard["face"] & object });

for (const look of ["qq", "multica"] as const) {
  appearance.set({ chat: look });
  // 回合块各状态 (msg-card/run.json): 状态, 正在…, 最近几步与前面 N 条, 清单, 等批准只给一句 + 看对话, 完成收起, 出错全露
  for (const fx of RUN as unknown as RunFx[]) {
    const card = withFace(fx.card);
    const b = runBlock(card);
    const h = renderToStaticMarkup(<MsgCardView card={card} channel="g1" seq={7} />);
    const tag = `${look} ${fx.name}`;
    ok(h.includes(`data-phase="${fx.view.phase}"`) && count(h, "run-block") === 1, `${tag}: 一张卡画成一个回合块, 阶段 ${fx.view.phase}`);
    ok(renderToStaticMarkup(<RunStatus card={card} />).includes(fx.view.status), `${tag}: 名字行状态 ${fx.view.status}`);
    ok(fx.view.summary.split(" · ").filter(Boolean).every((x) => b.summary.includes(x)), `${tag}: 摘要含协议的每一段 (${fx.view.summary})`);
    ok(!h.includes("turn-tail") && !h.includes('data-slot="turn-facts"'), `${tag}: 没有旧卡尾与小事实`);
    if (fx.view.live && fx.view.phase !== "ask") ok(h.includes('data-slot="run-live"') && h.includes(fx.view.live), `${tag}: 正在… 一行写 ${fx.view.live}`);
    else ok(!h.includes('data-slot="run-live"'), `${tag}: 没有正在… 一行`);
    if (fx.view.phase === "ask") ok(h.includes(TURN_ASK_TEXT) && h.includes(fx.card.ask!.title) && h.includes("data-turn-conv") && !h.includes("批准一次") && !h.includes("拒绝"), `${tag}: 等批准只写 ${TURN_ASK_TEXT} + 看对话, 不在群里就地批`);
    if (fx.view.collapsed) ok(h.includes('data-slot="run-summary"') && count(h, "run-step") === 0 && !h.includes('data-slot="run-plan"'), `${tag}: 完成后过程收成一行, 步骤与清单都收起`);
    if (fx.view.phase === "error") ok(count(h, "run-step") === fx.view.lines.length && !h.includes('data-slot="run-more"'), `${tag}: 出错全露 (${fx.view.lines.length} 步)`);
    if (fx.view.phase === "going" || fx.view.phase === "ask") {
      ok(b.hidden >= fx.view.hidden && (b.hidden > 0) === h.includes(`前面 ${b.hidden} 条`), `${tag}: 进行中只露最近几行, 前面 ${b.hidden} 条收起`);
      ok(b.shown.filter((x) => x.kind !== "gap").length <= 4, `${tag}: 露出的过程行不超过 4 行`);
    }
    const plan = !fx.view.collapsed && runBlock(card).view.plan;
    if (plan) ok(h.includes(plan.label), `${tag}: 清单 ${plan.label}`);
    const all = renderToStaticMarkup(<MsgCardView card={{ ...card, state: card.state }} />);
    if (card.parts.some((p) => p.type === "note" && p.ins)) ok(all.includes('data-slot="turn-insert"'), `${tag}: 补充永远露出 (收起时也在)`);
  }
  // 一回合多条 (run-fold/run.json): 中间短话 / 状态句 / 中间长回复是过程行, 最后一段实质内容是答案, 答案后的短话进 tail, 摘要同样例
  for (const fx of FOLD as unknown as FoldFx[]) {
    const card = withFace(fx.card);
    const tag = `${look} ${fx.name}`;
    const b = runBlock(card, { all: true });
    ok(b.summary === fx.expect.summary, `${tag}: 摘要 ${fx.expect.summary} (实际 ${b.summary})`);
    for (const l of fx.expect.lines) {
      const [kind, text] = l.split("|") as [string, string];
      ok(kind === "step" ? b.items.some((x) => x.kind === "step") : b.items.some((x) => x.kind === kind && "text" in x && x.text === text), `${tag}: 过程行 ${l}`);
    }
    ok((b.answer?.gap ?? null) === (fx.expect.answer?.gap ?? null) && (b.answer?.streaming ?? null) === (fx.expect.answer?.streaming ?? null), `${tag}: 答案与间隔 ${fx.expect.answer?.gap ?? "无答案"}`);
    ok(JSON.stringify(b.tail) === JSON.stringify(fx.expect.tail), `${tag}: tail`);
    const h = renderToStaticMarkup(<MsgCardView card={card} />);
    ok(count(h, "run-block") === 1, `${tag}: 一回合 ${card.parts.length} 段画成一个块`);
    if (fx.expect.answer?.streaming && b.answer?.digest.long) ok(h.includes('data-slot="run-writing"') && !h.includes('data-slot="run-live"'), `${tag}: 写长回复时只露尾巴, 不再另写正在…`);
  }
  // 长答案摘要 (run-fold/digest.json): 长的露标题 + 关键行 + 展开全文, 短的全露; 一件事一张卡里 (embed) 一律全文
  for (const fx of DIGEST as unknown as { name: string; md: string; me: string; expect: { long: boolean; title: string } }[]) {
    const card = withFace({ state: "done", parts: [{ type: "markdown", text: fx.md }], face: { ...FACE, at: 1, end: 2 } } as unknown as MsgCard);
    const h = renderToStaticMarkup(<MsgCardView card={card} />);
    const tag = `${look} ${fx.name}`;
    ok(fx.expect.long ? h.includes('data-slot="run-digest"') && h.includes('data-slot="run-full"') && h.includes("展开全文") : h.includes('data-slot="run-answer"') && !h.includes('data-slot="run-digest"'), `${tag}: ${fx.expect.long ? "长答案只露摘要" : "短答案全露"}`);
    if (fx.expect.long) ok(h.includes(fx.expect.title.replace(/&/g, "&amp;")), `${tag}: 摘要标题 ${fx.expect.title.slice(0, 20)}`);
  }
}

// 名字行状态带落定原因 (#2422, 同卡头 turnStateText): 已停下 · 原因; 没原因的老卡只写已停下; 掉线收口写掉线, 不写出错
const settled = (more: Partial<MsgCard>): string => renderToStaticMarkup(<RunStatus card={withFace({ state: "done", parts: [{ type: "markdown", text: "好的" }], face: { ...FACE, at: 1, end: 2 }, ...more } as unknown as MsgCard)} />);
for (const [cause, label] of Object.entries(TURN_SETTLE_CAUSE_LABEL)) ok(settled({ cause: cause as TurnSettleCause }).includes(`已停下 · ${label}`), `落定原因 ${cause}: 名字行写 已停下 · ${label}`);
ok(settled({}).includes(">已停下<"), "没有落定原因: 名字行只写 已停下");
ok(settled({ state: "error", cause: "idle2m", parts: [{ type: "note", tone: "danger", text: TURN_OFFLINE_NOTE }] }).includes(">掉线<"), "掉线收口: 名字行写 掉线, 不带原因");

// 讨论块 (run-fold/stream.json): 盖过同一批的桥接框, 默认收起只露协议给的几条, 展开全露 (两种排法共用这份排法, 只换外框, 截图核)
type SFx = { name: string; me: string; bridge: string[]; msgs: (ConvMsg & { from: string })[]; expect: { discussions: { anchor: number; seqs: number[]; shown: number[]; line: string }[]; runHidden: number[] } };
for (const fx of STREAM as unknown as SFx[]) {
  const c = withDiscussions(chatConvs(fx.msgs, (id) => fx.bridge.includes(id), fx.me));
  const inDisc = fx.expect.discussions.flatMap((x) => x.seqs.slice(1));
  ok(inDisc.every((s) => c.hidden.has(s)), `${fx.name}: 讨论里除锚以外不在原位 (${inDisc.join(",")})`);
  ok(fx.expect.discussions.every((x) => c.discussions.get(x.anchor)?.seqs.join() === x.seqs.join()), `${fx.name}: 讨论块同样例`);
  ok([...c.threads.values()].flat().every((t) => !t.replies.some((s) => fx.expect.discussions.some((d) => d.seqs.includes(s)))), `${fx.name}: 讨论盖过同一批的桥接框`);
  ok(fx.expect.discussions.length > 0 || [...runHidden({ bursts: new Map(), discussions: c.discussions })].length === 0, `${fx.name}: 没有讨论时不多收`);
}
const disc = (STREAM as unknown as SFx[]).find((x) => x.name === "场景 discuss @ done")!;
const d = chatConvs(disc.msgs, (id) => disc.bridge.includes(id), disc.me).discussions.get(3)!;
const shut = discussLayout(d, false), open = discussLayout(d, true);
ok(discussLine(d, (id) => id.replace(/^ctx:/, "")) === disc.expect.discussions[0]!.line, `讨论块标题 ${disc.expect.discussions[0]!.line}`);
ok(JSON.stringify(shut) === JSON.stringify([{ kind: "hidden", seqs: [3, 4, 5] }, ...d.shown.map((seq) => ({ kind: "row", seq }))]), "讨论块默认收起: 前 3 条 Agent 往来收成一行, 露出人话, @我 的与最后一条");
ok(open.length === d.seqs.length && open.every((x) => x.kind === "row"), `讨论块展开全露 ${d.seqs.length} 条`);
ok(DISC_KEY(3) === "disc3", "讨论块开合键 disc<锚>, 同设计 v5 multi 第 4 节");

// 一件事一张卡 (#2340) 的对话里, Agent 的回合卡画成回合块, 答案全文不折 (那里聊天内容不截断)
const long = (DIGEST as unknown as { name: string; md: string }[]).find((x) => x.name === "表格 + 日志 + 代码")!.md;
const turnMsg = { id: "e9", seq: 9, ts: 1, kind: "event", channel: "g1", source: { id: "ctx:ctx_hark", name: "Hark" }, data: { title: "t", severity: "info", card: { state: "done", parts: [{ type: "steps", steps: [{ name: "bash", status: "done", summary: "pnpm test" }] }, { type: "markdown", text: long }], face: { ...FACE, at: 1, end: 2 } } } };
const bubble = renderToStaticMarkup(<BubbleView e={{ key: "m9", seq: 9, at: 1, id: "ctx:ctx_hark", who: "Hark", human: false, add: false, to: [], blocks: [], m: turnMsg as never }} avatar={null} />);
ok(count(bubble, "run-block") === 1 && bubble.includes('data-slot="run-answer"') && !bubble.includes('data-slot="run-digest"') && bubble.includes("Markdown 解析"), "一件事一张卡: 回合块在对话气泡里, 答案全文");
console.log(`run-block.check: ${n} 项通过`);
