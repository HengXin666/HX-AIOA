// 群里接入 Agent 的请求自测: node --import tsx client/web/src/ui/chat/connect/connect.check.ts (不进应用包)
import { CLOUD_PRODUCTS, CTX_PRODUCTS } from "@hx-aioa/protocol";
import { autoIssue, credOf, kindOf, kindOfSlot, pollBody, productBrand, productOfSlot, productTags, slotOf, tokenRequest, unused, type Cred } from "./connect-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

ok(kindOf("local", "poll") === "local", "本地 Agent 不看云的模式");
ok(kindOf("cloud", "user") === "cloud-user" && kindOf("cloud", "poll") === "cloud-poll", "云 Agent 两种模式");
ok(same(tokenRequest("local", "1001", "codex"), { kind: "local", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], product: "codex" }), "本地 Agent: 范围本群, 权限上限, 带点的产品, 不带任务");
ok(same(tokenRequest("cloud-user", "1001", "manus"), { kind: "cloud-user", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], product: "manus" }), "用户触发: 带点的云产品, 不带任务");
ok(same(pollBody("1001", " 整理帖子 ", "hark"), { reads: ["1001"], mode: "full", task: "整理帖子", product: "hark" }), "定时巡群: 每轮任务是主人写的, 带点的云产品");
ok(slotOf("local", null) === null && slotOf("cloud-user", null) === null && slotOf("local", "kiro") === "local:kiro" && slotOf("cloud-poll", "manus") === "cloud-poll:manus", "没点产品就没有那句话; 每种 Agent 按产品各一格");
ok(productOfSlot("local:kiro") === "kiro" && kindOfSlot("local:kiro") === "local" && kindOfSlot("cloud-poll:hark") === "cloud-poll" && productOfSlot("cloud-user:chatgpt") === "chatgpt", "格子反查种类与产品");
ok(autoIssue("local:claude") && autoIssue("cloud-user:hark") && !autoIssue("cloud-poll:hark"), "只有定时巡群要先写任务");
ok([...CTX_PRODUCTS, ...CLOUD_PRODUCTS].filter((p) => p !== "other").every((p) => productBrand(p)), "除了 其他, 本地与云的每个产品都有品牌图标");
ok(productTags("cloud").at(-1)?.value === "other" && productTags("local").at(-1)?.value === "other" && productTags("cloud")[0]?.label === "Hark", "两边的 其他 都只在最后兜底; 云按协议顺序");
ok(productBrand("chatgpt") === "codex" && productBrand("muse") === "meta", "ChatGPT 用 OpenAI 的标, Meta Muse 用 Meta 的标");
ok(productBrand("dsh") === "deepseek" && productBrand("other") === null, "DSH 用 DeepSeek 的标");
const a: Cred = { slot: "local:codex", ref: "ctx_a", line: "x", copied: true };
const b: Cred = { slot: "cloud-user:hark", ref: "ctx_b", line: "y", copied: false };
ok(same(unused([a, b, undefined]), [b]), "只收回没复制过的");
ok(credOf([a, b], "ctx_b") === b && !credOf([a], "k1"), "帧按 ref 对上");

console.log(`connect.check: ${n} 项通过`);
