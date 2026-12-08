// 群里接入 Agent 的请求自测: node --import tsx client/web/src/ui/chat/connect/connect.check.ts (不进应用包)
import { kindOf, pollBody, tokenRequest } from "./connect-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

ok(kindOf("local", "poll") === "local", "本地 Agent 不看云 tab");
ok(kindOf("cloud", "user") === "cloud-user" && kindOf("cloud", "poll") === "cloud-poll", "云 Agent 两个 tab 两种模式");
ok(same(tokenRequest("local", "1001", " Codex ", "codex"), { kind: "local", name: "Codex", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], product: "codex" }), "本地 Agent: 范围本群, 权限上限, 带产品");
const user = tokenRequest("cloud-user", "1001", "Hark", "codex");
ok(same(user.perms, ["read", "send"]) && user.product === undefined, "用户触发: 不给 listen, 不带产品");
ok(same(pollBody("1001", { name: "整理员", task: " ", mode: "push" }), { name: "整理员", reads: ["1001"], mode: "push" }), "定时巡群: 空任务不带");
ok(pollBody("1001", { name: "a", task: "看帖", mode: "full" }).task === "看帖", "定时巡群: 带任务");

console.log(`connect.check: ${n} 项通过`);
