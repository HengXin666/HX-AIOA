import { AGENT_OPS } from "./ops-agent";
import type { OpDef, OpGroupId, OpMode, OpPerm, OpWait } from "./ops-def";
import { PEOPLE_OPS } from "./ops-people";

export * from "./ops-def";

// Agent 能力登记表 (#1042 P1, 设计 docs/design/agent-ops.md): 内核每个能做的动作一行, 文档页 #/docs/agent 与 docs/client/cli.md 清单都从这里读
// P1 只登记与生成文档; CLI, HTTP, MCP 从它生成, 插件 provides.ops 并进来, 都在后面几期

export const OP_PAGE_TITLE = "Agent 能力";
export const OP_PAGE_PURPOSE = "给主人与群成员看: Agent 能做什么, 给它某个权限意味着什么, 每做一件事花多少 CF 额度, 多久知道结果。Agent 自己读 help 与 skill。";

export type OpGroupInfo = { id: OpGroupId; title: string; purpose: string };
export const OP_GROUPS: readonly OpGroupInfo[] = [
  { id: "read", title: "读群与工作区", purpose: "读消息, 上下文, 搜索, 知识库, 能用的工作区" },
  { id: "listen", title: "听", purpose: "被 @ 的触发, 全局消息流, 派活后等回复" },
  { id: "msg", title: "发言", purpose: "发, 改, 撤, 置顶, 投票, 表情, 处理中" },
  { id: "topic", title: "议题", purpose: "开议题, 读卡, 改卡, 结论, 回退" },
  { id: "gateway", title: "云 Agent 网关", purpose: "列 Agent 与额度, 派活, 收回, 换人, 对话, 分组, 出口 IP" },
  { id: "thread", title: "协作线程", purpose: "Agent 之间挂在议题下的交接: 委派, 移交, 会诊, 评审; 类型化消息, 持久信箱, 超限升级" },
  { id: "workspace", title: "工作区", purpose: "本机工作区的映射, 交接包, 会话" },
  { id: "grant", title: "授权", purpose: "颁发, 改权限, 吊销外接令牌与群密钥" },
  { id: "admin", title: "工作区 / 群 / 域管理", purpose: "建, 改名, 换图标, 移动, 删除工作区, 项目, 域, 群, 管成员" },
  { id: "plugin", title: "插件", purpose: "安装, 更新, 开关, 信任, 设置插件" },
  { id: "system", title: "系统", purpose: "主人的实例设置, 提示词, 规则, 探针, 额度" },
  { id: "patrol", title: "定时巡群 (群密钥)", purpose: "装了 hx-aioa skill 的云 Agent 一轮一轮巡群用的命令" },
  { id: "local", title: "命令行本身", purpose: "更新, 版本, 帮助; 只在本机, 不花 CF 额度" },
];

export type OpPermInfo = { id: OpPerm; title: string; means: string };
// "给它这个权限意味着什么": 文档页在每个 op 的权限旁给出这一句
export const OP_PERMS: readonly OpPermInfo[] = [
  { id: "read", title: "read 读", means: "能读令牌范围内群的消息, 议题, 知识库与工作区列表" },
  { id: "listen", title: "listen 听", means: "被 @ 时能收到触发包" },
  { id: "send", title: "send 发言", means: "能以它的名字在范围内的群发消息, 改自己的消息, 开改结议题, 贴表情, 投票, 置顶" },
  { id: "dispatch", title: "dispatch 调度", means: "能用颁发人的云 Agent 网关: 列 Agent 与额度, 派活, 收回, 换人, 改名分组" },
  { id: "register", title: "register 自助接入", means: "能给自己或别的云 Agent 颁发新令牌, 新令牌不继承 register 与 dispatch" },
  { id: "provision", title: "provision 开通工作区", means: "能在颁发人的机器上新建工作区 (只建在它已能用的工作区旁边), 直授给自己, 并进它范围内颁发人管的项目映射, 放行颁发人 GitHub 授权里的那个仓库; 子令牌不继承" },
  { id: "skills", title: "skills 写共享 skill", means: "能在范围内的群层写与删作用域文件的 skills/<名>/ (还要 send); 别的 Agent 收活时会同步装上它写的 skill; 子令牌不继承" },
  { id: "key", title: "群密钥", means: "定时巡群 Agent 的身份: 读写它所在的群, 记已处理, 长期记忆" },
  { id: "token", title: "任一外接令牌", means: "只要令牌有效就能做, 只涉及令牌自己" },
  { id: "member", title: "登录的成员", means: "人自己在 Web 上做, 作用于自己的东西" },
  { id: "admin", title: "管理员", means: "工作区, 项目或群的管理员才能做, 影响所有成员" },
  { id: "owner", title: "主人", means: "只有实例主人能做, 影响整个实例" },
  { id: "none", title: "不要权限", means: "只在本机运行, 不连服务端" },
];

export type OpWaitInfo = { id: OpWait; title: string; cost: string; delay: string };
export const OP_WAITS: readonly OpWaitInfo[] = [
  { id: "push", title: "推送", cost: "一条 WS 连接, 等多久请求数都不变", delay: "服务端发出后 3 秒内到" },
  { id: "poll", title: "轮询", cost: "3 秒起翻倍封顶 30 秒地问, 等得越久请求越多", delay: "最多晚 30 秒知道" },
];
export const OP_CALL_DELAY = "一次往返, 通常 1 秒内";

export const OP_MODES: Record<OpMode, string> = { call: "调一次就返回", wait: "等到某件事发生", stream: "常驻持续输出" };

// 架构图的内容 (设计第 1 节): 登记表生成五个面, 七段模板管线 (每段是切点 op.<id>.<段>), 策略, 异步回执状态
export const OP_SURFACES = ["CLI hxaioa <分组> <动作>", "HTTP /api/v1/ops/<id>", "MCP 每个 op 一个 tool", "Web 文档页 #/docs/agent", "docs/client/cli.md 清单"] as const;
export const OP_STAGES = [
  { id: "parse", note: "按入参校验" },
  { id: "authorize", note: "deny-wins 只收紧" },
  { id: "meter", note: "限流, CF 计量" },
  { id: "run", note: "core: 或插件实现" },
  { id: "emit", note: "op_state 进流" },
  { id: "render", note: "text / json / mcp" },
  { id: "observe", note: "审计, 只读" },
] as const;
export const OP_HOOK = "切点 op.<id>.<段>, 通配 op.*.<段>";
export const OP_STRATEGIES = ["WaitStrategy: ws-stream > long-poll > backoff", "DeliverStrategy: bridge (派活) / gateway (探活)", "选哪个也是切点 strategy.<种类>.pick"] as const;
export const OP_STATES = ["accepted", "delivered", "joined", "running", "done"] as const;
export const OP_FAIL = "failed: undelivered | no_quota | network | timeout | revoked";
export const OP_MAP_LABELS = {
  title: "Agent 能力架构: 一张登记表, 一条模板管线, 处处可切",
  registry: "OpDef 登记表",
  idRule: "id = 分组.动作, 插件为 插件id.动作",
  surfaces: "由登记表生成的面",
  pipeline: "模板管线 runOp",
  strategies: "策略: 一套接口一套实现",
  states: "异步回执 op_state, 一条 WS 收全",
} as const;

export const OPS: readonly OpDef[] = [...AGENT_OPS, ...PEOPLE_OPS];

/** Agent 今天就能调: 有 CLI 命令。没有的在文档页标 "Agent 暂不可用"。 */
export const opAgentReady = (op: OpDef): boolean => Boolean(op.surfaces.cli);

export const opsOfGroup = (group: OpGroupId): OpDef[] => OPS.filter((o) => o.group === group);
