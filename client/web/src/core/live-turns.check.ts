// 进行中的回合卡 (#22166) 自测: node --import tsx client/web/src/core/live-turns.check.ts (不进应用包)
import type { Envelope, LiveTurn } from "@hx-aioa/protocol";
import { liveFrame, liveShown, type LiveMap } from "./live-turns-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const G = "1001";
const SRC = { id: "ctx:g_hark", name: "Hark", type: "ctx" };
const card = (state: "going" | "done", text: string) => ({ state, parts: [{ type: "markdown", text }], face: { title: "跑个长任务", who: SRC.id, at: 1 } });
const ev = (id: string, key: string, ts: number, o: { seq?: number; state?: "going" | "done"; topic?: number } = {}): Envelope =>
  ({ id, seq: o.seq ?? 0, ts, kind: "event", source: SRC, priority: "happening", channel: G, dedupeKey: key, data: { title: "x", severity: "normal", card: card(o.state ?? "going", id) }, ...(o.topic ? { topic: o.topic } : {}) }) as unknown as Envelope;
const turn = (e: Envelope): LiveTurn => ({ key: `${e.source.id}|${e.dedupeKey}`, ev: e });

let map: LiveMap = new Map();
const step = (f: Record<string, unknown>) => {
  const next = liveFrame(map, f);
  ok(next, `认得 ${String(f.t)} 帧`);
  map = next!;
};

// 开张: 「正在…」卡画在群流最后, seq 为 0
step({ t: "turn", channel: G, turns: [turn(ev("e1", "bridge:10", 100))] });
ok(liveShown(map.get(G), []).length === 1, "开张后画一张");
ok(liveShown(map.get(G), [])[0]!.seq === 0, "临时卡没有 seq");
// 同 key 整张替换, 不重复
step({ t: "turn", channel: G, turns: [turn(ev("e1", "bridge:10", 100))] });
ok(map.get(G)!.length === 1, "同 key 替换");
// 一回合拆出第二张
step({ t: "turn", channel: G, turns: [turn(ev("e2", "bridge:10#2", 101))] });
ok(liveShown(map.get(G), []).map((m) => m.id).join() === "e1,e2", "按开张时间排");
// 落定: 同 key 的消息到了, ev 为准, 临时卡不再画 (turn_gone 晚到或丢了也不重复)
const settled = ev("e1", "bridge:10", 100, { seq: 57, state: "done" });
ok(liveShown(map.get(G), [settled]).map((m) => m.id).join() === "e2", "ev 那条为准");
ok(liveShown(map.get(G), [{ ...settled, dedupeKey: undefined }]).map((m) => m.id).join() === "e2", "同 id 也算");
step({ t: "turn_gone", channel: G, keys: [`${SRC.id}|bridge:10`] });
ok(map.get(G)!.length === 1, "turn_gone 删掉");
// 刷新 / 连上: 整份替换 (VPS 拉回的才是真源)
step({ t: "turn", channel: G, turns: [turn(ev("e3", "bridge:11", 200))], full: true });
ok(map.get(G)!.map((t) => t.ev.id).join() === "e3", "full 整份替换");
step({ t: "turn", channel: G, turns: [], full: true });
ok(!map.has(G), "空的整份清掉这个群");
// 发进议题的回合卡不在群流画
step({ t: "turn", channel: G, turns: [turn(ev("e4", "bridge:12", 300, { topic: 7 }))] });
ok(liveShown(map.get(G), []).length === 0, "议题里的不进群流");
// 别的帧不认
ok(liveFrame(map, { t: "presence", channel: G, listening: [], typing: [] }) === null, "别的帧返回 null");
ok(liveFrame(map, { t: "turn", turns: [] }) === null, "没有群的帧不认");

console.log(`live-turns 自测 ${n} 条通过`);
