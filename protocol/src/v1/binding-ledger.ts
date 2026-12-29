import { BINDING_STAGES, type Binding, type BindingFake, type BindingStage } from "./binding";
import { API_V1 } from "./constants";
import { PATH_CTX } from "./ctx";

// 落实总账 (#2259): 主人看得到的所有群里, 每句原话 (Binding) 走到哪一步, 一处看; 服务端 GET /api/v1/bindings 跨群汇总
// 切点 topic.ledger.judge: 入参 LedgerJudgeIn, 结果 LedgerJudged; core: bindingLedger
export const PATH_BINDINGS = `${API_V1}/bindings`;
export const BINDINGS_Q = { stage: "stage", before: "before", limit: "limit" } as const;
export const BINDINGS_PAGE_DEFAULT = 50;
export const BINDINGS_PAGE_MAX = 200;
export const LEDGER_TITLE = "落实总账";
export const POINT_LEDGER_VIEW = "ui.overview.ledger";
// 六格: 派活 开工 PR 合入 部署 验收, 与 BINDING_STAGES 一一对应
export const LEDGER_STEPS = ["派活", "开工", "PR", "合入", "部署", "验收"] as const;
// 筛选里除了阶段还能选 假完成
export const LEDGER_FAKE = "fake";

// 代码托管里还开着的 issue / PR (切点 vcs.items.open); known 为假时不知道 (没接代码托管), 不判假完成
export type VcsOpen = { known: boolean; issues: number[]; prs: number[] };
export type LedgerItemState = "open" | "closed" | "merged";
export type LedgerItem = { n: number; url?: string; state?: LedgerItemState };
// 原话本身: 谁, 什么时候, 前一段正文; 原话已撤回或清掉时没有
export type LedgerSaid = { text: string; by?: string; name: string; ts: number };
export type LedgerRow = Binding & {
  roomTitle?: string;
  topicTitle?: string;
  said?: LedgerSaid;
  issueItems: LedgerItem[];
  prItems: LedgerItem[];
  fakeDone: boolean;
};
// total 几句原话; going 在途 (没到部署也不是假完成); fake 假完成; done 已落实 (部署或验收过, 不是假完成)
export type LedgerSummary = { total: number; going: number; fake: number; done: number; byStage: Record<BindingStage, number> };
export type BindingLedger = { rows: LedgerRow[]; summary: LedgerSummary; known: boolean; next?: string };

// 外接令牌读总账 (#2259): 令牌范围内的原话绑定 (议题范围的只给它的议题), 每行带已发的落实提醒, Agent 自己核三框
export const PATH_CTX_LEDGER = `${PATH_CTX}/ledger`;
export const CTX_LEDGER_Q = { room: "room", topic: "topic", stage: "stage", before: "before", limit: "limit" } as const;
// 一句原话已发的一条提醒: 阶段 (合入 / 部署 / 实测) 或假完成原因, 那条通知的 id 与时间; 同一步只会有一条 (去重键 群:seq:步)
export type LedgerNoticeSent = { step: BindingStage | `fake-${BindingFake}`; id: string; ts: number };
export type CtxLedgerRow = LedgerRow & { notices: LedgerNoticeSent[] };
export type CtxLedger = { rows: CtxLedgerRow[]; summary: LedgerSummary; known: boolean; next?: string };

export type LedgerJudgeIn = { bindings: Binding[]; open: VcsOpen };
export type LedgerJudged = { summary: LedgerSummary; fake: string[] };

const rank = (s: BindingStage) => BINDING_STAGES.indexOf(s);
export const ledgerKey = (b: { room: string; seq: number }) => `${b.room}\u0000${b.seq}`;
const PR_URL = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/pull\/(\d+)/;

/** 假完成: 跟的 issue 全关了 (看起来结了), 却还没部署或还有 PR 开着; 不知道开没开时不判。 */
export function isFakeDone(b: Binding, open: VcsOpen): boolean {
  if (!open.known || !b.issues.length || b.issues.some((n) => open.issues.includes(n))) return false;
  return rank(b.stage) < rank("deployed") || b.prs.some((n) => open.prs.includes(n));
}

/** 切点 topic.ledger.judge 的 core: 每个阶段几句, 假完成哪几句 (ledgerKey), 在途与已落实。 */
export function bindingLedger(x: LedgerJudgeIn): LedgerJudged {
  const byStage = Object.fromEntries(BINDING_STAGES.map((s) => [s, 0])) as Record<BindingStage, number>;
  const fake: string[] = [];
  let done = 0;
  for (const b of x.bindings) {
    byStage[b.stage] += 1;
    if (isFakeDone(b, x.open)) fake.push(ledgerKey(b));
    else if (rank(b.stage) >= rank("deployed")) done += 1;
  }
  const total = x.bindings.length;
  return { summary: { total, going: total - done - fake.length, fake: fake.length, done, byStage }, fake };
}

/** 一行的 issue / PR 胶囊: 地址从 PR 证据的仓库推, 开没开看 VcsOpen; 不开的 PR 到合入就算合了。 */
export function ledgerItems(b: Binding, open: VcsOpen): { issueItems: LedgerItem[]; prItems: LedgerItem[] } {
  const urls = b.evidence.flatMap((e) => (e.kind === "pr" ? [PR_URL.exec(e.ref)] : [])).filter((m): m is RegExpExecArray => !!m);
  const repo = urls[0]?.[1];
  const prUrl = (n: number) => urls.find((m) => Number(m[2]) === n)?.[0] ?? (repo ? `${repo}/pull/${n}` : undefined);
  const st = (isOpen: boolean, shut: LedgerItemState): { state?: LedgerItemState } => (open.known ? { state: isOpen ? "open" : shut } : {});
  const merged = rank(b.stage) >= rank("merged") ? "merged" : "closed";
  return {
    issueItems: b.issues.map((n) => ({ n, ...(repo ? { url: `${repo}/issues/${n}` } : {}), ...st(open.issues.includes(n), "closed") })),
    prItems: b.prs.map((n) => {
      const url = prUrl(n);
      return { n, ...(url ? { url } : {}), ...st(open.prs.includes(n), merged) };
    }),
  };
}

// 0 未到, 1 到了, 2 到了但差下一步 (合入没部署是黄, 不是绿)
export type LedgerCell = 0 | 1 | 2;
export function ledgerCells(stage: BindingStage): LedgerCell[] {
  const at = rank(stage);
  return BINDING_STAGES.map((_, i) => (i > at ? 0 : i === at && stage === "merged" ? 2 : 1));
}

/** 翻页游标: updatedAt 与 seq (seq 在一个 Hub 里全局唯一), 新的在前。 */
export const ledgerCursor = (b: { updatedAt: number; seq: number }) => `${b.updatedAt}:${b.seq}`;
export function parseLedgerCursor(v: string | null): { at: number; seq: number } | null {
  const m = v ? /^(\d+)(?::(\d+))?$/.exec(v) : null;
  return m ? { at: Number(m[1]), seq: m[2] ? Number(m[2]) : Number.MAX_SAFE_INTEGER } : null;
}
export const ledgerNewer = (a: Binding, b: Binding) => b.updatedAt - a.updatedAt || b.seq - a.seq;
