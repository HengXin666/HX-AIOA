// 两种 Agent 的用词与身份标自测: node --import tsx client/web/src/ui/chat/agent-kinds.check.ts (不进应用包)
import { MOCK_BOTS } from "../../core/projects-mock";
import { agentTag, issueChannel, myExtLine } from "./agent-kinds";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const agents = [{ sourceId: "src_build" }];
const xm = { id: MOCK_BOTS[0]!.id, name: MOCK_BOTS[0]!.name, type: "ctx" };

ok(agentTag(xm, agents, [], MOCK_BOTS) === "本地 Agent · 小明的", "本地 Agent 标颁发人");
ok(agentTag({ ...xm, id: "ctx:gone" }, agents, [], MOCK_BOTS) === "本地 Agent", "令牌没了也认得出是本地 Agent");
const hark = { ...MOCK_BOTS[0]!, id: "ctx:ctx_hk01", name: "Hark", kind: "cloud-user" as const };
ok(agentTag({ id: hark.id, name: "Hark", type: "ctx" }, agents, [], [...MOCK_BOTS, hark]) === "云 Agent · 小明的", "用户触发的云 Agent 也拿外接令牌, 标云 Agent (#534)");
ok(agentTag({ id: "src_build", name: "构建机器人" }, agents, [], MOCK_BOTS) === "云 Agent", "云 Agent 按来源 id 认");
ok(agentTag({ id: "src_x", name: "构建机器人" }, undefined, ["构建机器人"], MOCK_BOTS) === "云 Agent", "子号没有云 Agent 资料时按在听的名字认");
ok(agentTag({ id: "src_x", name: "构建机器人" }, agents, ["构建机器人"], MOCK_BOTS) === undefined, "有资料时只认来源 id, 同名的不算");
ok(agentTag({ id: "user:u2", name: "林", type: "user" }, agents, [], MOCK_BOTS) === undefined, "人不标");

ok(myExtLine(MOCK_BOTS, "u_xm") === "小明的助手 在读这个群", "我颁发的在读就列名字");
ok(myExtLine(MOCK_BOTS, "u_hx").startsWith("在输入框 + 菜单里"), "我没有在读的: 说在群里哪接");
ok(myExtLine(undefined, "u_hx").startsWith("在输入框 + 菜单里"), "还没读到也给说明");

ok(issueChannel("issue:1105") === "1105", "颁发路径段带群号");
ok(issueChannel(undefined) === null && issueChannel("issue:") === null && issueChannel("x") === null, "别的路径段不打开颁发");

console.log(`agent-kinds.check: ${n} 项通过`);
