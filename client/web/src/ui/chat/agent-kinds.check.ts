// 两种 Agent 的用词与身份标自测: node --import tsx client/web/src/ui/chat/agent-kinds.check.ts (不进应用包)
import { MOCK_BOTS } from "../../core/projects-mock";
import { agentTag, botLabel } from "./agent-kinds";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const agents = [{ sourceId: "src_build" }];
const xm = { id: MOCK_BOTS[0]!.id, name: MOCK_BOTS[0]!.name, type: "ctx" };

ok(agentTag(xm, agents, [], MOCK_BOTS) === "本地 Agent · 小明 接入", "本地 Agent 标颁发人");
ok(agentTag({ ...xm, id: "ctx:gone" }, agents, [], MOCK_BOTS) === "Agent", "令牌没了又没盖种类的旧消息只写 Agent, 不冒充本地 (#586)");
ok(agentTag({ ...xm, id: "ctx:gone", kind: "cloud-user" }, agents, [], MOCK_BOTS) === "云 Agent", "令牌结束后按消息上盖的种类认 (#586)");
ok(agentTag({ ...xm, kind: "cloud-user" }, agents, [], MOCK_BOTS) === "云 Agent · 小明 接入", "盖的种类优先于在读列表 (列表还没刷新)");
ok(agentTag({ id: "src_new", name: "新巡群", type: "agent" }, [], [], MOCK_BOTS) === "云 Agent", "群密钥来源就是定时巡群的云 Agent");
const hark = { ...MOCK_BOTS[0]!, id: "ctx:ctx_hk01", name: "Hark", kind: "cloud-user" as const };
ok(agentTag({ id: hark.id, name: "Hark", type: "ctx" }, agents, [], [...MOCK_BOTS, hark]) === "云 Agent · 小明 接入", "用户触发的云 Agent 也拿外接令牌, 标云 Agent (#534)");
ok(agentTag({ id: "src_build", name: "构建机器人" }, agents, [], MOCK_BOTS) === "云 Agent", "云 Agent 按来源 id 认");
ok(agentTag({ id: "src_x", name: "构建机器人" }, undefined, ["构建机器人"], MOCK_BOTS) === "云 Agent", "子号没有云 Agent 资料时按在听的名字认");
ok(agentTag({ id: "src_x", name: "构建机器人" }, agents, ["构建机器人"], MOCK_BOTS) === undefined, "有资料时只认来源 id, 同名的不算");
ok(agentTag({ id: "user:u2", name: "林", type: "user" }, agents, [], MOCK_BOTS) === undefined, "人不标");

ok(botLabel(MOCK_BOTS[0]!) === "本地 Agent" && botLabel(hark) === "云 Agent", "群资料按种类写, 不把用户触发的写成本地 Agent");


console.log(`agent-kinds.check: ${n} 项通过`);
