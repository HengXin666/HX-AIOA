import type { CrFinding, CrLedgerOp, CrRepo, CrRound, CrRoundNo, CrRoundState, CrRun, CrRunKey, CrRunState } from "@hx-aioa/protocol";

// 界面总览的一轮摘要: 评审 Agent, 过了闸门的新发现条数与判已解决条数 (取自 meta, 不带全文)
export type CrRoundBrief = CrRunKey & { n: CrRoundNo; state: CrRoundState; at: number; agent: string; found: number; resolved: number };

/** 评审插件唯一的存储边界 (D1 实现在 d1-store.ts; 别的实现过了契约单测 test/review-store.contract.ts 才算能用); 写方法都是条件写, 回 false 表示期望状态不符, 一次没写。 */
export interface ReviewStore {
  repo(uid: string, repo: string): Promise<CrRepo | null>;
  repos(uid: string): Promise<CrRepo[]>;
  saveRepo(r: CrRepo): Promise<void>;
  // 界面删仓库配置; 已有的评审记录不动
  dropRepo(uid: string, repo: string): Promise<void>;
  run(k: CrRunKey): Promise<CrRun | null>;
  // from 为 null: 只在这个 run 还没有时新建
  putRun(r: CrRun, from: CrRunState | null): Promise<boolean>;
  due(now: number): Promise<CrRun[]>;
  // 按 (run, n) 取一轮: 开轮前看这一轮是新开, 重派 (expired / failed 后) 还是已交在等发布
  round(k: CrRunKey, n: CrRoundNo): Promise<CrRound | null>;
  // 一个 PR 的全部轮 (界面台账详情)
  rounds(k: CrRunKey): Promise<CrRound[]>;
  // 同一 run + n 只成一次, 并发占位只有一个拿到 true
  claimRound(r: CrRound): Promise<boolean>;
  // 只在库里这一轮仍是 was 读到的 state 与 tries 时写, 并发交结果只有一个拿到 true
  moveRound(r: CrRound, was: Pick<CrRound, "state" | "tries">): Promise<boolean>;
  // CLI 动作按本轮 ctx 令牌认轮
  roundByGrant(grant: string): Promise<CrRound | null>;
  // 派出或已交还没发布的轮 (超时扫描)
  openRounds(): Promise<CrRound[]>;
  ledger(k: CrRunKey): Promise<CrFinding[]>;
  // 一个事务: 任一步失败整批不留痕; 线程映射随发现一起写
  applyLedger(k: CrRunKey, ops: CrLedgerOp[]): Promise<void>;
  runs(uid: string, limit: number, before?: number): Promise<CrRun[]>;
  // 这个账号最近 limit 轮的摘要, 新的在前 (界面总览一次读完, 不逐个 PR 读)
  recentRounds(uid: string, limit: number): Promise<CrRoundBrief[]>;
}
