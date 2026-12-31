import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// 群里的多条 Agent 消息与多方讨论: 协议 run-fold 按样例出摘要, 回合块与讨论块; 安卓 RunFoldTest 读同一份 protocol/fixtures/run-fold
const P = await import("@hx-aioa/protocol");
const fx = <T>(n: string): T[] => JSON.parse(readFileSync(new URL(`../../protocol/fixtures/run-fold/${n}`, import.meta.url), "utf8")) as T[];

type DigestCase = { name: string; md: string; me: string; expect: unknown };
type RunCase = { name: string; card: Parameters<typeof P.runOf>[0]; tookMs?: number; expect: unknown };
type StreamCase = { name: string; me: string; bridge: string[]; msgs: Parameters<typeof P.chatConvs>[0]; expect: unknown };

test("长答案摘要按样例: 标题, 关键行, 折不折, @我, 代码与表格", () => {
  for (const c of fx<DigestCase>("digest.json")) {
    const d = P.digest(c.md, { me: c.me });
    const got = { title: d.title, lines: d.lines.map((l) => `${l.kind}|${l.text}`), long: d.long, askMe: d.askMe, code: d.code.map((x) => `${x.lang}:${x.n}`), tables: d.tables, approx: d.approx };
    assert.deepEqual(got, c.expect, c.name);
  }
});

const lineSig = (l: ReturnType<typeof P.runOf>["lines"][number]) => `${l.kind}${"text" in l ? `|${l.text}` : l.kind === "step" ? `|${l.step.name}` : ""}`;

test("一回合一块按样例: 过程行, 答案, 答案后的短话, 等批准, 收起后的一行", () => {
  for (const c of fx<RunCase>("run.json")) {
    const r = P.runOf(c.card);
    const got = { lines: r.lines.map(lineSig), nStep: r.nStep, nSay: r.nSay, answer: r.answer && { at: r.answer.at, gap: r.answer.gap, streaming: r.answer.streaming }, tail: r.tail, live: r.live, ask: r.ask?.title ?? null, summary: P.runSummary(r, c.tookMs) };
    assert.deepEqual(got, c.expect, c.name);
  }
});

test("群流的讨论块, CLI 连发, 巡群回指与卡顶收 @ 按样例", () => {
  const name = (id: string) => id.replace(/^(ctx|agent):/, "");
  for (const c of fx<StreamCase>("stream.json")) {
    const b = P.chatConvs(c.msgs, (id) => c.bridge.includes(id), c.me);
    const got = {
      asks: [...P.runAsks(b)],
      bursts: [...b.bursts].map(([anchor, x]) => ({ anchor, from: x.from, seqs: x.seqs })),
      discussions: [...b.discussions].map(([anchor, d]) => ({ anchor, seqs: d.seqs, agents: d.agents, people: d.people, live: d.live, atMe: d.atMe, shown: d.shown, line: P.discussLine(d, name) })),
      handled: [...b.handled],
      runHidden: [...P.runHidden(b)].sort((x, y) => x - y),
    };
    assert.deepEqual(got, c.expect, c.name);
  }
});

test("进行中只露最近几行, 间隔行不算", () => {
  const say = (n: number) => Array.from({ length: n }, () => ({ kind: "say" as const }));
  assert.deepEqual(P.runLiveWindow(say(3)), { from: 0, hidden: 0 });
  assert.deepEqual(P.runLiveWindow([...say(3), { kind: "gap" }, ...say(3)]), { from: 2, hidden: 2 });
  assert.deepEqual(P.runLiveWindow([...say(4), { kind: "gap" }, ...say(4)]), { from: 5, hidden: 4 });
  assert.deepEqual(P.runLiveWindow(say(9), true), { from: 0, hidden: 0 });
});

test("间隔与字数写法, 来源推断, 卡里 @ 我", () => {
  assert.equal(P.runGapText(10 * 60_000), "10 分钟后");
  assert.equal(P.runGapText(65 * 60_000), "1 小时 5 分钟后");
  assert.equal(P.digestApprox(1234), 1200);
  assert.equal(P.digestFacts({ approx: 450, code: [{ lang: "log", n: 64 }, { lang: "kotlin", n: 13 }], tables: 1 }), "约 450 字 · 日志 64 行 · 代码 13 行 · 表格 1");
  const bridged = (id: string) => id === "ctx:hark";
  assert.equal(P.convSrc({ from: "ctx:hark" }, bridged), "bridge");
  assert.equal(P.convSrc({ from: "ctx:cli" }, bridged), "cli");
  assert.equal(P.convSrc({ from: "agent:k1", covers: [3] }, bridged), "patrol");
  assert.equal(P.convSrc({ from: "u1" }, bridged), "human");
  assert.equal(P.cardAtMe({ parts: [{ type: "markdown", text: "需要你 @恒心 确认" }] }, "恒心"), true);
  assert.equal(P.cardAtMe({ parts: [{ type: "steps", steps: [] }] }, "恒心"), false);
});

test("讨论门槛: 两个 Agent 往来再多, 接力深度不到 DISCUSS_MIN_HOP 也不收", () => {
  const msgs = [
    { seq: 1, ts: 0, from: "me", mine: true, mentions: ["ctx:a", "ctx:b"] },
    { seq: 2, ts: 30_000, from: "ctx:a", mine: false, replySeq: 1, hop: 1 },
    { seq: 3, ts: 60_000, from: "ctx:b", mine: false, replySeq: 1, hop: 1, mentions: ["ctx:a"] },
    { seq: 4, ts: 90_000, from: "ctx:a", mine: false, replySeq: 1, hop: 1, mentions: ["ctx:b"] },
  ];
  const yes = (id: string) => id.startsWith("ctx:");
  assert.equal(P.chatConvs(msgs, yes, "me").discussions.size, 0);
  const deeper = msgs.map((m) => (m.seq === 4 ? { ...m, replySeq: 3, hop: P.DISCUSS_MIN_HOP } : m));
  assert.deepEqual([...P.chatConvs(deeper, yes, "me").discussions.keys()], [2]);
});
