// 消息操作权限自测, 表与安卓 canRecall / GroupHandler.actions 对照: node --import tsx client/web/src/ui/chat/msg-perms.check.ts (不进应用包)
import { RECALL_WINDOW_MS } from "@hx-aioa/protocol";
import { canRecall, DELETE_NOTE, msgPerms, type MsgPermsInput } from "./msg-perms";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const NOW = 1_000_000_000;
const base: MsgPermsInput = {
  seq: 10,
  ts: NOW,
  mine: false,
  hasFile: false,
  accountOwner: false,
  now: NOW,
};
const at = (ago: number) => NOW - ago;

// 撤回: [说明, 输入, 能不能]
const RECALL: [string, Partial<MsgPermsInput>, boolean][] = [
  ["子号撤回自己刚发的", { mine: true, role: "member" }, true],
  ["子号撤回自己 2 分钟整的", { mine: true, role: "member", ts: at(RECALL_WINDOW_MS) }, true],
  ["子号撤回自己超过 2 分钟的", { mine: true, role: "member", ts: at(RECALL_WINDOW_MS + 1) }, false],
  ["子号撤回别人的", { role: "member" }, false],
  ["没加入的群撤回自己的 (仍按 2 分钟)", { mine: true }, true],
  ["群管理员撤回别人很久以前的", { role: "admin", ts: at(3_600_000) }, true],
  ["群主撤回别人的", { role: "owner", ts: at(3_600_000) }, true],
  ["主账号在任何群都能撤回", { accountOwner: true, ts: at(3_600_000) }, true],
  ["还没有 seq 的不能撤回", { mine: true, seq: 0 }, false],
  ["管理员也不撤回没有 seq 的", { role: "admin", seq: 0 }, false],
];
for (const [what, p, want] of RECALL) ok(canRecall({ ...base, ...p }) === want, what);

// 删除: 管理员删所有人的, 其他人只删本机
ok(msgPerms({ ...base, role: "member" }).delete === "local", "子号删除只删本机");
ok(msgPerms({ ...base }).delete === "local", "没有群身份只删本机");
ok(msgPerms({ ...base, role: "admin" }).delete === "server", "群管理员删除所有人的");
ok(msgPerms({ ...base, role: "owner" }).delete === "server", "群主删除所有人的");
ok(msgPerms({ ...base, accountOwner: true, role: "member" }).delete === "server", "主账号删除所有人的");
ok(DELETE_NOTE.local.includes("本机") && DELETE_NOTE.server.includes("所有人"), "确认说明与安卓同文");

// 收藏与存网盘: 所有账号都有 (收藏按账号存, 子号存进主人授权的文件夹), 与安卓 GroupHandler.actions 一致
ok(msgPerms({ ...base, accountOwner: true }).favorite, "主账号能收藏");
ok(msgPerms({ ...base, role: "member" }).favorite, "子号能收藏");
ok(msgPerms({ ...base }).favorite, "没有群身份也能收藏");
ok(msgPerms({ ...base, accountOwner: true, hasFile: true }).drive, "主账号的附件能存网盘");
ok(msgPerms({ ...base, role: "member", hasFile: true }).drive, "子号的附件能存网盘");
ok(!msgPerms({ ...base, accountOwner: true }).drive, "没有附件不给存网盘");
ok(!msgPerms({ ...base, role: "member" }).drive, "子号没有附件也不给存网盘");

console.log(`msg-perms.check: ${n} 项通过`);
