// 群里接入 Agent 的请求自测: node --import tsx client/web/src/ui/chat/connect/connect.check.ts (不进应用包)
import { credOf, kindOf, pollBody, tokenRequest, unused, type Cred } from "./connect-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

ok(kindOf("local", "poll") === "local", "本地 Agent 不看云的模式");
ok(kindOf("cloud", "user") === "cloud-user" && kindOf("cloud", "poll") === "cloud-poll", "云 Agent 两种模式");
const brief = { task: " 被 @ 时改代码 ", product: "codex" as const };
ok(same(tokenRequest("local", "1001", brief), { kind: "local", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], task: "被 @ 时改代码", product: "codex" }), "本地 Agent: 范围本群, 权限上限, 带主人写的职责与选的产品");
ok(same(tokenRequest("cloud-user", "1001", brief), { kind: "cloud-user", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], task: "被 @ 时改代码" }), "用户触发: 带职责, 不带产品");
ok(same(pollBody("1001", " 整理帖子 "), { reads: ["1001"], mode: "full", task: "整理帖子" }), "定时巡群: 每轮任务是主人写的");
const a: Cred = { kind: "local", ref: "ctx_a", line: "x", copied: true };
const b: Cred = { kind: "cloud-user", ref: "ctx_b", line: "y", copied: false };
ok(same(unused([a, b, undefined]), [b]), "只收回没复制过的");
ok(credOf([a, b], "ctx_b") === b && !credOf([a], "k1"), "帧按 ref 对上");

console.log(`connect.check: ${n} 项通过`);
