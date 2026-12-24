// 切点契约的形状 (#578, 设计 docs/design/aop.md 第 3.1 节); 登记表本身在 aop.ts 与 aop-points-*.ts
export type AopField = "ctx" | "list" | "scalar" | "trail";
export type AopFieldDef = { type: string; kind: AopField };
export type AopSubject = "sender" | "recipient" | "issuer" | "viewer" | "resource-owner" | "deploy";
// 除主体自己外还有谁启用的切面能进链 (第 3.5 节)
export type AopReach = "room-owner" | "deploy-owner" | "agent-issuer";
export type AopMode = "observe" | "modify" | "around" | "replace";
// 切面声明它改哪些入参 / 结果字段: scalar 用 set, list 用 add / remove (true 为任意项)
export type AopWrite = { field: `in.${string}` | `out.${string}` | "out"; add?: readonly unknown[] | true; remove?: readonly unknown[] | true; set?: true };
export type AopPointDef = {
  run: "server" | "client" | "both";
  sync: boolean;
  subject: AopSubject;
  // 主体账号 uid 在入参里的点分路径 (uid / grant.uid / by ...); 不写或取不到时链退回 "任一账号启用"
  subjectAt?: string;
  reach?: readonly AopReach[];
  // 入参归属哪些插件的点分路径 (值为插件 id 或其数组); 短路只对只归属自己的入参有效, 归属取不到时不限
  claim?: string;
  // 异步点单个切面的超时, 只算它自己的时间, 不含 next 里的
  budgetMs?: number;
  input: Record<string, AopFieldDef>;
  output: Record<string, AopFieldDef>;
  // 默认实现 (最里层的 core: 切面) 与它的出处
  core: string;
  issue: string;
};

export const ctx = (type: string): AopFieldDef => ({ type, kind: "ctx" });
export const list = (type: string): AopFieldDef => ({ type, kind: "list" });
export const scalar = (type: string): AopFieldDef => ({ type, kind: "scalar" });
export const trail = (type: string): AopFieldDef => ({ type, kind: "trail" });
// 常用的 reach 组合: 本群群主与部署主人; 只有部署主人
export const REACH_ROOM = ["room-owner", "deploy-owner"] as const;
export const REACH_DEPLOY = ["deploy-owner"] as const;
