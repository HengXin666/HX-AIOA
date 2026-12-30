// Agent 能力登记表的形状 (#1042, 设计 docs/design/agent-ops.md 第 2 节); 表本身在 ops-agent.ts 与 ops-people.ts, 合并与说明在 ops.ts
export type OpMode = "call" | "wait" | "stream";
// 等待走推 (WS, 等多久都不多花请求) 还是拉 (退避轮询, 等得越久请求越多)
export type OpWait = "push" | "poll";
export type OpGroupId = "read" | "listen" | "msg" | "topic" | "gateway" | "workspace" | "grant" | "admin" | "plugin" | "system" | "patrol" | "local" | "thread";
// 外接令牌的权限 (CtxPerm) 原样沿用; key 群密钥, member 登录的成员, admin 工作区 / 项目 / 群管理员, owner 主人, token 任一外接令牌, none 本机不要权限
export type OpPerm = "read" | "listen" | "send" | "dispatch" | "register" | "provision" | "skills" | "key" | "token" | "member" | "admin" | "owner" | "none";
// 今天有哪些面: cli 是确切的命令写法 (有它才算 Agent 可用), http 是 "方法 路径", web 是人在 Web 上能点
export type OpSurfaces = { cli?: string; alias?: string; http?: string; web?: boolean };
export type OpCost = { requests: number; wait?: OpWait };

export type OpDef = {
  id: string;
  group: OpGroupId;
  title: string;
  perm: OpPerm;
  mode: OpMode;
  cost: OpCost;
  surfaces: OpSurfaces;
  // 管理级: 建删改工作区 / 项目 / 域 / 群, 颁发与吊销, 装插件, 改实例设置
  sensitive?: boolean;
  since?: string;
  issue?: string;
  owner: "core";
};

export type OpExtra = { mode?: OpMode; cost?: OpCost; sensitive?: boolean; since?: string; issue?: string };

export const COST_ONE: OpCost = { requests: 1 };
export const COST_PUSH: OpCost = { requests: 1, wait: "push" };
export const COST_POLL: OpCost = { requests: 1, wait: "poll" };
export const COST_LOCAL: OpCost = { requests: 0 };
export const SENSITIVE: OpExtra = { sensitive: true };

/** 一个分组的行工厂: 只写和默认 (call, 1 个请求) 不同的。 */
export const opRow =
  (group: OpGroupId) =>
  (action: string, title: string, perm: OpPerm, surfaces: OpSurfaces, x: OpExtra = {}): OpDef => ({
    id: `${group}.${action}`,
    group,
    title,
    perm,
    mode: x.mode ?? "call",
    cost: x.cost ?? COST_ONE,
    surfaces,
    ...(x.sensitive ? { sensitive: true } : {}),
    ...(x.since ? { since: x.since } : {}),
    ...(x.issue ? { issue: x.issue } : {}),
    owner: "core",
  });
