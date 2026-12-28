import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const P = await import("@hx-aioa/protocol");
const { parseClientFrame, quietDrops, QUIET_DROP_FRAMES, TURN_FRAME, TURN_GONE_FRAME, MENTION_STATUS_FRAME, WORKSPACE_UPDATE_FRAME, CA_REPLY_FRAME } = P;
const { Sockets } = await import("../src/sockets");
const { PROTO_V1 } = await import("../src/constants");

// 后台安静 (#2224, 议题 #31769): 安卓 :link 没界面绑着时服务端不发界面专用的流式帧, 消息照常即时送到
type Got = { t: string; bytes: number; at: number };
type Fake = WebSocket & { got: Got[]; att: Record<string, unknown> };

let clock = 0;
function hub() {
  const wss: Fake[] = [];
  const sockets = new Sockets(() => wss, () => new Set<string>());
  const connect = (att: Record<string, unknown>): Fake => {
    const ws = {
      got: [] as Got[],
      att: { proto: PROTO_V1, role: "client", ...att },
      deserializeAttachment() { return this.att; },
      serializeAttachment(v: Record<string, unknown>) { this.att = v; },
      send(text: string) { this.got.push({ t: JSON.parse(text).t, bytes: Buffer.byteLength(text), at: clock }); },
    } as unknown as Fake;
    wss.push(ws);
    sockets.reset();
    return ws;
  };
  return { sockets, connect };
}

const cards = JSON.parse(readFileSync(new URL("../../protocol/fixtures/msg-card/turns.json", import.meta.url), "utf8")) as { card: unknown }[];
const ev = (seq: number, text = "收到") => ({ id: `e${seq}`, seq, ts: seq, kind: "event", source: { type: "agent", id: "k_bot", name: "Bot" }, channel: "g1", data: { text } }) as never;
const turnEv = (i: number) => ({ ...(ev(0) as object), id: `t${i}`, dedupeKey: `turn-${i}`, data: { card: cards[i % cards.length]!.card } }) as never;
const hosts = (n: number) => ({ t: "hosts", hosts: Array.from({ length: n }, (_, i) => ({ subject: `probe-h${i}`, info: { hostname: `h${i}`, os: "linux", agent: { sessions: [{ id: `s${i}`, title: "调研群晖首页布局", updated: clock }] } } })) });

/**
 * 后台 1 小时的样例负载 (推算口径写在 PR): 云 Agent 回合 30 个 x 每回合 12 步临时帧 + 1 帧收卡, 主机索引变化 120 次 (8 台),
 * @ 投递状态 60, 工作区心跳变化 60, 云 Agent 回复回调 10, 真消息 60 条。
 */
function hour(s: InstanceType<typeof Sockets>) {
  const turns = 30, steps = 12, hostChanges = 120, mentions = 60, workspaces = 60, replies = 10, msgs = 60;
  for (let i = 0; i < turns; i++) {
    for (let k = 0; k < steps; k++) { clock += 10; s.toEvAudience(turnEv(i), { t: TURN_FRAME, channel: "g1", turns: [{ key: `k_bot|turn-${i}`, ev: turnEv(i) }] }); }
    s.toEvAudience(turnEv(i), { t: TURN_GONE_FRAME, channel: "g1", keys: [`k_bot|turn-${i}`] });
  }
  for (let i = 0; i < hostChanges; i++) { clock += 30; s.toV1Clients(hosts(8)); }
  for (let i = 0; i < mentions; i++) s.toUser("u_owner", "u_owner", { t: MENTION_STATUS_FRAME, channel: "g1", seq: i, item: { state: "sent" } });
  for (let i = 0; i < workspaces; i++) s.toAllClients({ t: WORKSPACE_UPDATE_FRAME, conn: "c1" });
  for (let i = 0; i < replies; i++) s.toUser("u_owner", "u_owner", { t: CA_REPLY_FRAME, gateway: "g", messageId: `m${i}`, status: "done" });
  for (let i = 1; i <= msgs; i++) { clock += 60; s.deliverEv(ev(i, "进度: 第 " + i + " 步")); }
}

const sum = (g: Got[]) => ({ frames: g.length, kb: Math.round(g.reduce((a, x) => a + x.bytes, 0) / 1024), ev: g.filter((x) => x.t === "ev").length });

test("后台 1 小时: 安静的 :link 只收消息, 流式帧一帧不收, 消息与前台连接同一时刻到", () => {
  const { sockets, connect } = hub();
  const before = connect({ device: "android-link-a", bg: true });
  const after = connect({ device: "android-link-b", bg: true, quiet: true });
  const web = connect({ device: "web-1" });
  hour(sockets);
  const b = sum(before.got), a = sum(after.got);
  console.log(`后台 1 小时样例: 改前 ${b.frames} 帧 ${b.kb} KB (消息 ${b.ev}); 改后 ${a.frames} 帧 ${a.kb} KB (消息 ${a.ev})`);
  assert.equal(a.ev, 60);
  assert.equal(a.ev, b.ev);
  assert.ok(after.got.every((x) => !QUIET_DROP_FRAMES.includes(x.t)));
  assert.equal(b.frames, 30 * 13 + 120 + 60 + 60 + 10 + 60);
  assert.equal(a.frames, 60);
  // 即时: 每条消息在安静连接上的到达时刻与前台连接相同 (同一次发送里送出, 不排队不攒批)
  const at = (w: Fake) => w.got.filter((x) => x.t === "ev").map((x) => x.at);
  assert.deepEqual(at(after), at(web));
});

test("quiet 帧中途切换: 关掉后流式帧照常收, 再开又停", () => {
  const { sockets, connect } = hub();
  const link = connect({ device: "android-link-a", bg: true, quiet: true });
  const frame = { t: TURN_FRAME, channel: "g1", turns: [] };
  sockets.toEvAudience(ev(1), frame);
  sockets.setQuiet(link, false);
  sockets.toEvAudience(ev(1), frame);
  sockets.setQuiet(link, true);
  sockets.toEvAudience(ev(1), frame);
  sockets.deliverEv(ev(2));
  assert.deepEqual(link.got.map((x) => x.t), [TURN_FRAME, "ev"]);
  assert.equal(link.att.quiet, true);
  sockets.setQuiet(link, false);
  assert.equal("quiet" in link.att, false);
});

test("协议: quiet 帧解析与丢弃表只含界面专用帧", () => {
  assert.deepEqual(parseClientFrame(JSON.stringify({ t: "quiet", on: true })), { t: "quiet", on: true });
  assert.equal(parseClientFrame(JSON.stringify({ t: "quiet", on: "yes" })), null);
  for (const t of ["ev", "msg", "task", "sent", "reaction", "chat_sync", "sense_sync", "welcome", "settings", "agents"]) assert.equal(quietDrops({ t }), false, t);
  for (const t of [TURN_FRAME, TURN_GONE_FRAME, "hosts", MENTION_STATUS_FRAME, WORKSPACE_UPDATE_FRAME, CA_REPLY_FRAME]) assert.equal(quietDrops({ t }), true, t);
  assert.equal(quietDrops(null), false);
});
