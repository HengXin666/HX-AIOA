import type { AopMode, AopReach, AopWrite } from "@hx-aioa/protocol";

// 切面的清单声明 (设计 docs/design/aop.md 第 3.2 节): 没声明 mode / writes 的旧切面按 around, 改全部非 ctx 字段, 出错照旧往外抛
export type AspectMeta = {
  mode?: AopMode;
  writes?: readonly AopWrite[];
  // after: 我包在这些插件外面; before: 我在它们里面 (与 UI 的皮同向)
  before?: readonly string[];
  after?: readonly string[];
  // 经别的账号启用进链要声明的 reach; 不写只在主体账号的链里
  reach?: readonly AopReach[];
  budgetMs?: number;
};
// 连接点里宿主给的部分: 当前切面自己 (插件 id 与启用人), 主体账号, 超时信号
export type AopJp = { self: { id: string; uid?: string }; subject?: string; signal: AbortSignal };
// 链上的一个账号: uid 与它经哪种 reach 进来 (空为主体自己)
export type AopAcct = { uid: string; via: readonly AopReach[] };
