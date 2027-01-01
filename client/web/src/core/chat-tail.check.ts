// 没打开过的群的最近几条 (#17754) 自测: node --import tsx client/web/src/core/chat-tail.check.ts (不进应用包)
import { badgeFor } from "./badge";
import { notifyView, type Message } from "./notify-model";
import { atMeChats } from "./bell-model";
import { pushTail, recentOf } from "./chat-tail";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const ME = "owner";
const G = "1001";
const msg = (seq: number, o: { mentions?: string[]; by?: string; del?: boolean } = {}): Message =>
  ({ id: `e${seq}`, seq, ts: seq, kind: "event", source: { id: "user:u_a", name: "a", type: "user" }, priority: "happening", data: { title: "hi", severity: "normal" }, by: o.by ?? "u_a", ...(o.mentions ? { mentions: o.mentions } : {}), ...(o.del ? { deleted: { mode: "delete" } } : {}) }) as Message;
const nv = notifyView({ view: { workspaces: [], projects: [], stars: [] }, chats: [{ channel: G, updated: 1 }], all: false, me: { uid: ME, owner: true } });
const chat = { channel: G, updated: 1, read: 10 };
const atMe = (m: Message) => Boolean(m.mentions?.includes(ME));
const alerts = (msgs: readonly Message[]) => atMeChats([{ chat, title: G, msgs, preview: "", ts: 0 }], ME, (c, ms) => badgeFor(c, ms, nv, ME).alerts, atMe).length;

// 修前的口径: 没线程只看最后一条
{
  const at = msg(11, { mentions: [ME] });
  const reply = msg(12, { by: "u_b" });
  ok(alerts([reply]) === 0, "修前: @我后面再来一条, 只看最后一条就丢了提醒");
  let tail = pushTail(undefined, at);
  tail = pushTail(tail, reply);
  ok(alerts(recentOf(undefined, tail, reply)) === 1, "修后: 最近几条里还有 @我, 提醒在");
  ok(badgeFor(chat, recentOf(undefined, tail, reply), nv, ME).unread === 2, "修后: 未读 2 条, 不再是 1");
}
// 收进规则
{
  let t = pushTail(undefined, msg(13));
  t = pushTail(t, msg(11));
  ok(t.map((m) => m.seq).join() === "11,13", "按 seq 排");
  t = pushTail(t, msg(13, { del: true }));
  ok(t.map((m) => m.seq).join() === "11", "删除墓碑去掉");
  let big: Message[] = [];
  for (let i = 1; i <= 5; i++) big = pushTail(big, msg(i), 3);
  ok(big.map((m) => m.seq).join() === "3,4,5", "只留最近 keep 条");
}
// recentOf: 有线程用线程; 最后一条比最近几条新时并上
{
  const items = [msg(1)];
  ok(recentOf(items, [msg(2)], msg(3)) === items, "有线程用线程");
  ok(recentOf(undefined, undefined, msg(3)).length === 1, "什么都没有时退回最后一条");
  ok(recentOf(undefined, [msg(2)], msg(3)).map((m) => m.seq).join() === "2,3", "最后一条更新就并上");
  ok(recentOf(undefined, [msg(2), msg(3)], msg(3)).length === 2, "最后一条已在里面不重复");
}
console.log(`chat-tail.check: ${n} 项通过`);
