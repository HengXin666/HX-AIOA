// 未读分隔线与新消息浮条纯逻辑自测: node --import tsx client/web/src/ui/chat-view/unread.check.ts (不进应用包)
import { aboveLabel, belowLabel, newSince, unreadState, type SeenItem } from "./unread";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const it = (seq: number, mine = false, gone = false): SeenItem => ({ seq, mine, gone });
const items = [it(10), it(11, true), it(12), it(13, false, true), it(14, true), it(15)];

let s = unreadState(items, 11, true);
ok(s.first === 12 && s.count === 2, "已读 11: 第一条未读 12, 自己发的与撤回的不算");
ok(s.loaded, "本地有已读位置更早的消息, 算取到了");
ok(!unreadState(items.slice(2), 11, true).loaded, "本地最早一条在已读位置之后, 中间可能还有");
ok(aboveLabel(s) === "2 条未读", "顶部浮条报条数");

s = unreadState(items, 15, true);
ok(s.count === 0 && s.first === undefined, "全读过: 没有分隔线");

s = unreadState(items, 3, true);
ok(!s.loaded && s.first === undefined && s.count === 3, "未读开头还在服务端: 不画分隔线, 条数是下限");
ok(aboveLabel(s) === "3+ 条未读", "下限带加号");
ok(unreadState(items, 3, false).first === 10, "没有更早的了: 本地第一条就是开头");

s = unreadState([it(20, true), it(21, true)], 19, true);
ok(s.count === 0, "只有自己发的: 没有未读");

ok(newSince(items, 12) === 1, "离开底部后只数别人的, 撤回的不数");
ok(newSince(items, 15) === 0, "没有新的");
ok(belowLabel(3, "回到最新") === "3 条新消息" && belowLabel(0, "回到最新") === "回到最新", "底部浮条文案");

console.log(`unread.check: ${n} 项通过`);
