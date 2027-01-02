// "需要我" 两端同源 (#2502) 自测: node --import tsx src/core/need-me.check.ts (不进应用包)
import type { NeedMeItem, OverviewItem, TaskSnapshot } from "@hx-aioa/protocol";
import type { CollabItem } from "./bell-model";
import { blockedKeys, needMeRows, needMeSig } from "./need-me-model";

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`失败: ${what}`);
}
const T = 1_767_000_000_000;
const local: CollabItem[] = [
  { id: "t1", kind: "task", title: "要不要合", meta: "开发", ts: T + 3, channel: "g1", href: "#/chat/g1", go: "task" },
  { id: "e5", kind: "event", title: "给评审意见", meta: "林木", ts: T + 2, channel: "g2", href: "#/chat/g2/8", go: "chat" },
  { id: "e9", kind: "event", title: "本机还没被藏的", meta: "林木", ts: T + 1, href: "", go: "chat" },
  { id: "g3", kind: "chat", title: "发布群 里有人 @我", meta: "看下", ts: T + 9, channel: "g3", href: "#/chat/g3/2", go: "chat" },
];
const server: NeedMeItem[] = [
  { id: "t:t1", kind: "task", title: "要不要合", at: T + 3, channel: "g1" },
  { id: "e:e5", kind: "event", title: "给评审意见", at: T + 2, channel: "g2" },
  { id: "e:e7", kind: "event", title: "本机还没到的", at: T + 4, channel: "g4" },
];

ok(needMeRows(null, local).length === local.length, "没拉到服务端那份时回落本机");
const rows = needMeRows(server, local);
ok(rows.map((r) => `${r.kind}:${r.id}`).join() === "task:t1,event:e5,event:e7,chat:g3", "成员与顺序取服务端, 本机多出来的事件不算, @我 补在最后");
ok(rows[0]!.meta === "开发" && rows[1]!.href === "#/chat/g2/8", "本机有的用本机快照画 (带按钮与跳转)");
ok(rows[2]!.href.includes("g4") && rows[2]!.meta === "", "服务端有本机没有的画通用行, 点开去它的群");
ok(needMeRows([...server, { id: "m:g3", kind: "mention", title: "x", at: T }], local).filter((r) => r.kind === "chat").length === 1, "服务端也给了 @我 时不重复");
ok(needMeRows(server, local, (id) => id === "e7").every((r) => r.id !== "e7"), "本机刚处理掉的事件不等服务端就藏");
ok(needMeRows([], local).map((r) => r.id).join() === "g3", "服务端说没有就只剩 @我");

const task = (id: string, state: TaskSnapshot["state"], updated: number) => ({ id, state, updated }) as TaskSnapshot;
const ev = (id: string, ts: number) => ({ ev: { id, ts } }) as OverviewItem;
const a = needMeSig([task("t1", "waiting", 1), task("t2", "running", 1)], [ev("e1", 1)], 0);
ok(a === needMeSig([task("t2", "running", 5), task("t1", "waiting", 1)], [ev("e1", 1)], 0), "在跑的任务进度变了不重拉");
ok(a !== needMeSig([task("t1", "waiting", 2)], [ev("e1", 1)], 0), "等我回答的任务变了重拉");
ok(a !== needMeSig([task("t1", "waiting", 1)], [ev("e1", 1)], 1), "分诊变了重拉");

// 关卡 (needMeOfGate) 点进议题; 提问 (本地 Agent 要人) 有群去群, 没群去 Agent 页; 都不是事件, 点开不记已读 (go open)
const extra = needMeRows([{ id: "g:42", kind: "gate", title: "发布 v2", at: T, channel: "g1", topic: 42 }, { id: "a:l:k1", kind: "ask", title: "反重力 要人: 删表", at: T, channel: "g2" }, { id: "a:l:k2", kind: "ask", title: "反重力 要人: x", at: T }], []);
ok(extra[0]!.href === "#/chat/g1/topic/42" && extra[0]!.go === "open" && extra[0]!.title.includes("发布 v2"), "关卡点开进议题");
ok(extra[1]!.href === "#/chat/g2" && extra[1]!.go === "open", "带群的提问去群");
ok(extra[2]!.href === "#/agent" && extra[2]!.go === "open", "没群的提问去 Agent 页");

// 在线状态里回合 blocked 的 Agent 并进签名: 本地 Agent 要人立即重拉
const typing = (id: string, turn?: "blocked" | "working") => ({ id, name: id, until: 0, ...(turn ? { work: { state: "working" as const, turn } } : {}) });
const keys = blockedKeys([{ channel: "g1", typing: [typing("ctx:k1", "blocked"), typing("ctx:k2", "working"), typing("user:u")] }, { channel: "g2", typing: [typing("ctx:k1", "blocked")] }]);
ok(keys.join() === "g1:ctx:k1,g2:ctx:k1", "只取回合 blocked 的, 按 群:id");
ok(a === needMeSig([task("t1", "waiting", 1)], [ev("e1", 1)], 0, []), "没有 blocked 时签名与原来一致");
ok(a !== needMeSig([task("t1", "waiting", 1)], [ev("e1", 1)], 0, keys), "有 Agent 转成 blocked 重拉");
ok(needMeSig([], [], 0, ["g1:x", "g2:y"]) === needMeSig([], [], 0, ["g2:y", "g1:x"]), "顺序不影响签名");
console.log("need-me ok");
