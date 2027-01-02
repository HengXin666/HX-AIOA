import { BINDING_STAGES, BINDING_VERDICTS, type Binding, type BindingFake, type BindingStage, type BindingVerdict } from "./binding";
import { API_V1 } from "./constants";
import { PATH_CTX } from "./ctx";

// 落实总账 (#2259): 主人看得到的所有群里, 每句原话 (Binding) 走到哪一步, 一处看; 服务端 GET /api/v1/bindings 跨群汇总
// 切点 topic.ledger.judge: 入参 LedgerJudgeIn, 结果 LedgerJudged; core: bindingLedger
export const PATH_BINDINGS = `${API_V1}/bindings`;
export const BINDINGS_Q = { stage: "stage", before: "before", limit: "limit" } as const;
export const BINDINGS_PAGE_DEFAULT = 50;
export const BINDINGS_PAGE_MAX = 200;
export const LEDGER_TITLE = "全局盘面";
export const POINT_LEDGER_VIEW = "ui.overview.ledger";
// 六格: 派活 开工 PR 合入 部署 验收, 与 BINDING_STAGES 一一对应
export const LEDGER_STEPS = ["派活", "开工", "PR", "合入", "部署", "验收"] as const;
// 筛选里除了阶段还能选 假完成, 待验收, 打回
export const LEDGER_FAKE = "fake";
export const LEDGER_WAITING = "waiting";
export const LEDGER_REJECTED = "rejected";
// 归档的行 (#2622) 默认不在列表与计数里, ?stage=archived 只看它们
export const LEDGER_ARCHIVED = "archived";

// 代码托管里还开着的 issue / PR (切点 vcs.items.open); known 为假时不知道 (没接代码托管), 不判假完成
export type VcsOpen = { known: boolean; issues: number[]; prs: number[] };
export type LedgerItemState = "open" | "closed" | "merged";
export type LedgerItem = { n: number; url?: string; state?: LedgerItemState };
// 原话本身: 谁, 什么时候, 前一段正文; 原话已撤回或清掉时没有
export type LedgerSaid = { text: string; by?: string; name: string; ts: number; title?: string };
export type LedgerRow = Binding & {
  roomTitle?: string;
  topicTitle?: string;
  said?: LedgerSaid;
  issueItems: LedgerItem[];
  prItems: LedgerItem[];
  fakeDone: boolean;
};
// total 几句原话; going 在途 (没到部署也不是假完成); fake 假完成; done 已落实 (部署或验收过, 不是假完成); waiting 待主人验收; rejected 被打回
// 以上都不算归档的; archived 归档了几句 (#2622, 总账接口总会带)
export type LedgerSummary = { total: number; going: number; fake: number; done: number; waiting: number; rejected: number; byStage: Record<BindingStage, number>; archived?: number };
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

/** 待主人验收 (#2622): 合入以后或交了截图, 还没通过也没被打回; 打回的在执行者手上, 另算。 */
export function ledgerFlag(b: Binding): typeof LEDGER_WAITING | typeof LEDGER_REJECTED | undefined {
  if (b.review?.verdict === "reject") return LEDGER_REJECTED;
  if (b.review?.verdict === "pass" || b.stage === "verified") return undefined;
  return rank(b.stage) >= rank("merged") || b.evidence.some((e) => e.kind === "shot") ? LEDGER_WAITING : undefined;
}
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
  const flags = { [LEDGER_WAITING]: 0, [LEDGER_REJECTED]: 0 };
  for (const b of x.bindings) {
    byStage[b.stage] += 1;
    const f = ledgerFlag(b);
    if (f) flags[f] += 1;
    if (isFakeDone(b, x.open)) fake.push(ledgerKey(b));
    else if (rank(b.stage) >= rank("deployed")) done += 1;
  }
  const total = x.bindings.length;
  return { summary: { total, going: total - done - fake.length, fake: fake.length, done, waiting: flags[LEDGER_WAITING], rejected: flags[LEDGER_REJECTED], byStage }, fake };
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

// 主人手工登记, 验收, 补证据 (#2622): 只许主人; 登记的行在主人自己的虚拟群 ledger:<uid> 下, seq 是登记时刻
export const PATH_BINDINGS_REVIEW = `${PATH_BINDINGS}/review`;
export const PATH_BINDINGS_EVIDENCE = `${PATH_BINDINGS}/evidence`;
export const PATH_BINDINGS_ARCHIVE = `${PATH_BINDINGS}/archive`;
const LEDGER_ROOM_PREFIX = "ledger:";
export const ledgerRoomOf = (uid: string) => `${LEDGER_ROOM_PREFIX}${uid}`;
export const isLedgerRoom = (room: string) => room.startsWith(LEDGER_ROOM_PREFIX);
export const LEDGER_ROOM_TITLE = "主人登记";
export const LEDGER_HXOA_TITLE = "hxoa 上报";
/** 虚拟群里的行从哪来: hxoad 上报的与主人手工登记的。 */
export const ledgerRoomTitle = (b: { dispatch?: unknown }) => (b.dispatch ? LEDGER_HXOA_TITLE : LEDGER_ROOM_TITLE);
export const LEDGER_NOTE_MAX = 200;
const TEXT_MAX = 500;
const NAME_MAX = 64;
const LIST_MAX = 20;
const SHOTS_MAX = 12;
const REF_MAX = 500;
const NUM_MAX = 9_999_999;
export type LedgerRegister = { text: string; agents: string[]; issues: number[]; prs: number[]; entry?: string; shots: string[] };
export type LedgerReview = { room: string; seq: number; verdict: BindingVerdict; note?: string };
export type LedgerEvidence = { room: string; seq: number; entry?: string; shots: string[] };
export type LedgerArchive = { room: string; seq: number; archived: boolean };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const HTTPS = /^https:\/\/\S+$/;
const isEntry = (v: string) => v.startsWith("#/") || HTTPS.test(v);

function strs(v: unknown, what: string, max: number, each: number): string[] | string {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== "string" || !x.trim() || x.length > each)) return `${what} 是最多 ${max} 个非空字符串 (每个不超 ${each} 字)`;
  return [...new Set((v as string[]).map((x) => x.trim()))];
}

function nums(v: unknown, what: string): number[] | string {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > LIST_MAX || v.some((x) => !Number.isInteger(x) || x <= 0 || x > NUM_MAX)) return `${what} 是最多 ${LIST_MAX} 个正整数`;
  return [...new Set(v as number[])];
}

function entryShots(o: Obj): { entry?: string; shots: string[] } | string {
  const e = o.entry;
  if (e !== undefined && (typeof e !== "string" || e.length > REF_MAX || (e.trim() && !isEntry(e.trim())))) return "入口是站内地址 (#/ 开头) 或 https 地址";
  const shots = strs(o.shots, "截图", SHOTS_MAX, REF_MAX);
  if (typeof shots === "string") return shots;
  if (shots.some((x) => !HTTPS.test(x))) return "截图地址要是 https 开头的图片地址";
  const entry = typeof e === "string" ? e.trim() : "";
  return { ...(entry ? { entry } : {}), shots };
}

function keyOf(o: Obj): { room: string; seq: number } | string {
  if (typeof o.room !== "string" || !o.room || !Number.isInteger(o.seq) || (o.seq as number) <= 0) return "要给 room 与 seq (正整数)";
  return { room: o.room, seq: o.seq as number };
}

/** POST /api/v1/bindings 的正文: 原话必填, 派给谁, issue / PR 号, 入口, 截图地址; 出错给中文原因。 */
export function parseLedgerRegister(v: unknown): LedgerRegister | string {
  if (!isObj(v)) return "正文要是 JSON 对象";
  const text = typeof v.text === "string" ? v.text.trim() : "";
  if (!text || text.length > TEXT_MAX) return `原话必填, 不超 ${TEXT_MAX} 字`;
  const agents = strs(v.agents, "派给谁", LIST_MAX, NAME_MAX);
  const issues = nums(v.issues, "issue 号");
  const prs = nums(v.prs, "PR 号");
  const es = entryShots(v);
  for (const x of [agents, issues, prs, es]) if (typeof x === "string") return x;
  return { text, agents: agents as string[], issues: issues as number[], prs: prs as number[], ...(es as { entry?: string; shots: string[] }) };
}

/** POST /api/v1/bindings/review 的正文: 打回必须带一句话 (1 到 200 字), 通过可带可不带。 */
export function parseLedgerReview(v: unknown): LedgerReview | string {
  if (!isObj(v)) return "正文要是 JSON 对象";
  const k = keyOf(v);
  if (typeof k === "string") return k;
  if (!(BINDING_VERDICTS as readonly unknown[]).includes(v.verdict)) return "verdict 是 pass (通过) 或 reject (打回)";
  const note = typeof v.note === "string" ? v.note.trim() : "";
  if (v.note !== undefined && typeof v.note !== "string") return "note 是一句话";
  if (note.length > LEDGER_NOTE_MAX) return `那句话不超 ${LEDGER_NOTE_MAX} 字`;
  if (v.verdict === "reject" && !note) return "打回要写一句话给执行者";
  return { ...k, verdict: v.verdict as BindingVerdict, ...(note ? { note } : {}) };
}

/** POST /api/v1/bindings/evidence 的正文: 至少给入口或一张截图。 */
export function parseLedgerEvidence(v: unknown): LedgerEvidence | string {
  if (!isObj(v)) return "正文要是 JSON 对象";
  const k = keyOf(v);
  if (typeof k === "string") return k;
  const es = entryShots(v);
  if (typeof es === "string") return es;
  if (!es.entry && !es.shots.length) return "至少给入口或一张截图";
  return { ...k, ...es };
}

/** POST /api/v1/bindings/archive 的正文: archived 是 true (归档) 或 false (取消归档)。 */
export function parseLedgerArchive(v: unknown): LedgerArchive | string {
  if (!isObj(v)) return "正文要是 JSON 对象";
  const k = keyOf(v);
  if (typeof k === "string") return k;
  if (typeof v.archived !== "boolean") return "archived 是 true (归档) 或 false (取消归档)";
  return { ...k, archived: v.archived };
}
