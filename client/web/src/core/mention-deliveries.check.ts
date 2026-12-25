import type { MentionDeliveriesAt, MentionDelivery } from "@hx-aioa/protocol";
import { mentionStore } from "./mention-deliveries";

// 投递状态缓存 (#1578): 一页一批一次请求, 滚回来不再问, 帧原地换, 只有还在等的才重取
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const d = (id: string, state: MentionDelivery["state"]): MentionDelivery => ({ id, name: id, state });
const state = new Map<number, MentionDelivery[]>();
const asks: number[][] = [];
const tick = () => new Promise((r) => setTimeout(r, 0));
const store = mentionStore(async (_c, seqs) => (asks.push(seqs), { at: Object.fromEntries(seqs.map((s) => [s, state.get(s) ?? []])) } satisfies MentionDeliveriesAt));

// 一页 10 条自己发的 @: 前 5 条在等 A, 后 5 条已回复
for (let s = 1; s <= 10; s++) state.set(s, [d("ctx:A", s <= 5 ? "waiting" : "replied")]);
const seen = new Map<number, MentionDelivery[]>();
const mount = () => Array.from({ length: 10 }, (_, i) => store.watch("g", i + 1, (x) => seen.set(i + 1, x)));
let offs = mount();
await tick();
same(asks, [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]], "一页十条一次请求");
same(seen.get(1), [d("ctx:A", "waiting")], "拿到状态");

// 滚走再滚回来 / 切群回来 4 次: 不再问
for (let i = 0; i < 4; i++) {
  offs.forEach((f) => f());
  offs = mount();
}
await tick();
same(asks.length, 1, "露面多次不再问");

// 后面一条 @ A 落定 (seq 11), 推来一帧: 前 5 条还在等 A, 并成一批重取一次
for (let s = 1; s <= 5; s++) state.set(s, [d("ctx:A", "delivered")]);
store.frame({ channel: "g", seq: 11, item: d("ctx:A", "delivered") });
await tick();
same(asks.slice(1), [[1, 2, 3, 4, 5]], "帧后还在等的并成一批");
same(seen.get(3), [d("ctx:A", "delivered")], "重取后更新");

// 这条自己的帧原地换, 不发请求
store.frame({ channel: "g", seq: 7, item: d("ctx:A", "failed") });
await tick();
same(seen.get(7), [d("ctx:A", "failed")], "帧原地换");
same(asks.length, 2, "帧本身不发请求");

// 断线重连: 都不在等了, 不问
store.reconnect();
await tick();
same(asks.length, 2, "没在等的不重取");

// 原来的做法同一场景: 首次 10 + 露面 4 次 x 10 + 帧后 5 条各一次 = 55 次; 现在 2 次
console.log(`投递状态缓存自测通过: 请求 ${asks.length} 次 (原来同场景 55 次)`);
