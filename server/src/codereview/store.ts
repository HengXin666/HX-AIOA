import type { CrFinding, CrFindingStatus, CrRepo, CrRound, CrRoundState, CrRun, CrRunKey, CrRunState } from "@hx-aioa/protocol";

// 台账的一步: add 只在这条 fp 还没有时插入; set 只在当前状态等于 from 时整条替换; 重跑同一批收敛到同一结果
export type LedgerOp = { kind: "add"; finding: CrFinding } | { kind: "set"; from: CrFindingStatus; finding: CrFinding };

/** 评审插件唯一的存储边界 (D1 实现在 d1-store.ts; 别的实现过了契约单测 test/review-store.contract.ts 才算能用); 写方法都是条件写, 回 false 表示期望状态不符, 一次没写。 */
export interface ReviewStore {
  repo(uid: string, repo: string): Promise<CrRepo | null>;
  repos(uid: string): Promise<CrRepo[]>;
  saveRepo(r: CrRepo): Promise<void>;
  run(k: CrRunKey): Promise<CrRun | null>;
  // from 为 null: 只在这个 run 还没有时新建
  putRun(r: CrRun, from: CrRunState | null): Promise<boolean>;
  due(now: number): Promise<CrRun[]>;
  // 同一 run + n 只成一次, 并发占位只有一个拿到 true
  claimRound(r: CrRound): Promise<boolean>;
  moveRound(r: CrRound, from: CrRoundState): Promise<boolean>;
  // CLI 动作按本轮 ctx 令牌认轮
  roundByGrant(grant: string): Promise<CrRound | null>;
  // 派出或已交还没发布的轮 (超时扫描)
  openRounds(): Promise<CrRound[]>;
  ledger(k: CrRunKey): Promise<CrFinding[]>;
  // 一个事务: 任一步失败整批不留痕; 线程映射随发现一起写
  applyLedger(k: CrRunKey, ops: LedgerOp[]): Promise<void>;
  runs(uid: string, limit: number, before?: number): Promise<CrRun[]>;
}
