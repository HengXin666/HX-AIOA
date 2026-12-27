// hxaioa history (#28146): 两端收进回合卡卡顶的那条 (只 @ 一个 Agent) 照常拉回并写进本地记录, 行首后多一个 [收进回合卡 #卡] 标记; 多 @ 不标
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { turnAsks } from "../src/format.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const ASKS = JSON.parse(readFileSync(new URL("../../protocol/fixtures/msg-card/turn-asks.json", import.meta.url), "utf8"));
const MSGS = "/api/v1/chats/g1/messages";
const TS = 1_700_000_000_000;
const user = (seq, text, mentions) => ({ seq, ts: TS + seq, channel: "g1", kind: "event", source: { id: "user:u1", name: "HX", type: "user" }, mentions, data: { title: text } });
const card = (seq, agent, reply) => ({ seq, ts: TS + seq, channel: "g1", kind: "event", source: { id: agent, name: agent, type: "ctx", mode: "bridge" }, reply: { seq: reply, src: "HX", text: "" }, dedupeKey: `bridge:${reply}`, data: { title: "好的", card: { state: "done", parts: [], face: { src: reply, at: TS } } } });

test("turnAsks 与协议同一份样例: 只 @ 一个 Agent 才收, 多 @ / 还 @ 了人 / Agent 派的活不收", () => {
  for (const c of ASKS) assert.deepEqual([...turnAsks(c.msgs)], c.asks, c.name);
});

test("history: 被收进回合卡的那条照常在记录里 (txt 与 jsonl), 标 [收进回合卡 #卡]; 多 @ 那条不标", async () => {
  const list = [user(1, "@Hark 查下首页", ["ctx:hk"]), card(2, "ctx:hk", 1), user(3, "@Hark @Grok 各写一版", ["ctx:hk", "ctx:gk"]), card(4, "ctx:hk", 3), card(5, "ctx:gk", 3)];
  const srv = await fakeServer((r) => (r.path === MSGS ? { json: { messages: r.query.before ? list : [] } } : undefined));
  const dir = home();
  try {
    const r = await run(dir, srv.base, ["history", "--channel", "g1"]);
    assert.equal(r.code, 0, r.stderr);
    const txt = readFileSync(join(dir, "history", "g1.txt"), "utf8").trim().split("\n");
    assert.equal(txt.length, 5, "5 条都在");
    assert.match(txt[0], /^#1 .* HX \[收进回合卡 #2\]: @Hark 查下首页$/);
    assert.match(txt[2], /^#3 .* HX: @Hark @Grok 各写一版$/, "多 @ 不标");
    assert.ok(!txt.slice(1).some((l) => l.includes("收进回合卡")), "只标那一条");
    const json = readFileSync(join(dir, "history", "g1.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(json.map((e) => e.seq), [1, 2, 3, 4, 5], "原始 JSON 一条不少");
  } finally {
    await srv.close();
  }
});
