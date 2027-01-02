import { MAX_VIEW_LIST, type CrFinding, type CrFindingStatus, type CrRepo, type CrRound, type CrRoundState, type CrRun, type CrRunKey, type CrSeverity, type ViewNode, type ViewRow, type ViewStep, type ViewStepStatus } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import { CR_ROUNDS_DEFAULT, CR_VIEW_CALL } from "./constants";
import type { ReviewStore } from "./store";
import { badge, block, clip, FINDING, KIND, MODE, prName, ROUND_BADGE, RUN_BADGE, runActions, SEVERITY, sha, VERDICT, VERDICT_TONE } from "./view-pr";

// 台账详情: 条目头, 各轮时间线, 逐轮收敛柱图, 发现按档位分三组; 每块一个 key, 停止 / 再审只换动到的块
export const DETAIL_KEY = { head: "cr-pr-head", rounds: "cr-pr-rounds", conv: "cr-pr-conv", find: "cr-pr-find" } as const;
export type DetailKey = (typeof DETAIL_KEY)[keyof typeof DETAIL_KEY];
export type DetailData = { run: CrRun; repo: CrRepo | null; rounds: CrRound[]; ledger: CrFinding[] };

const STEP: Record<CrRoundState, ViewStepStatus> = { dispatched: "current", submitted: "current", published: "done", expired: "error", failed: "error" };
const PENDING = new Set<CrFindingStatus>(["open", "lost"]);
const ENDED = new Set<CrFindingStatus>(["resolved", "closed"]);
const SEVERITIES: CrSeverity[] = ["must", "should", "nit"];
const NUMBERED = /^\d+$/;
const CONV_NOTE = "新开: 首次出现在这一轮的发现; 解决: 已解决且最后一次核对落在这一轮的发现 (同 PR 总评的口径); 新开一轮比一轮少就是在收敛";

// 条目头的封面: 仓库主人的 GitHub 头像
const ownerAvatar = (repo: string) => `https://avatars.githubusercontent.com/${encodeURIComponent(repo.slice(0, repo.indexOf("/")))}`;
const pending = (ledger: CrFinding[]) => ledger.filter((f) => PENDING.has(f.status)).length;
const roundTitle = (r: CrRound) => (NUMBERED.test(r.n) ? `第 ${r.n} 轮` : `答复 ${r.n.slice(1)}`);

function head(d: DetailData): ViewNode {
  const { run } = d;
  const limit = d.repo?.rounds ?? CR_ROUNDS_DEFAULT;
  const open = pending(d.ledger);
  return ui.hero(prName(run), {
    cover: ownerAvatar(run.repo),
    sub: run.summary ? clip(run.summary) : `结论 ${VERDICT[run.verdict]}`,
    badges: [badge(RUN_BADGE[run.state]), ui.badge(`结论 ${VERDICT[run.verdict]}`, VERDICT_TONE[run.verdict])],
    facts: [ui.cell("已审", `${run.round}/${limit} 轮`), ui.cell("待改", String(open), open ? "warning" : "success"), ui.cell("最近提交", sha(run.head)), { label: "更新", time: ui.time(run.updated, "ago") }],
    actions: [...runActions(run, CR_VIEW_CALL.open), ui.action(CR_VIEW_CALL.home, "返回", { icon: "layers" })],
    key: DETAIL_KEY.head,
  });
}

/** 各轮时间线, 按开始时刻从上到下: 首轮全量 → 跟进 → 答复; 次行 类型 · 上下文 · 评审 Agent · 提交 · 状态 (没开成的带原因)。 */
function roundsNode(d: DetailData): ViewNode {
  const items: ViewStep[] = [...d.rounds]
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_VIEW_LIST)
    .map((r) => {
      const why = r.meta?.why ?? r.meta?.wsBlock;
      const note = [KIND[r.kind], MODE[r.mode], r.meta?.agent, sha(r.head), ROUND_BADGE[r.state].text, why && clip(why, 80)].filter(Boolean).join(" · ");
      return { id: r.n, title: roundTitle(r), status: STEP[r.state], note };
    });
  return block(`各轮 · ${d.rounds.length}`, [items.length ? { t: "steps", items } : ui.empty("还没开过轮")], { key: DETAIL_KEY.rounds, icon: "git-branch" });
}

/** 逐轮收敛: 每个编号轮一格, 新开与解决两个系列。 */
function convNode(d: DetailData): ViewNode {
  const last = Math.max(d.run.round, 0, ...d.ledger.map((f) => Math.max(f.first, f.last)));
  const labels = Array.from({ length: last }, (_, i) => `第${i + 1}轮`);
  const by = (pick: (f: CrFinding, n: number) => boolean) => labels.map((_, i) => d.ledger.filter((f) => pick(f, i + 1)).length);
  const found = by((f, n) => f.first === n);
  const fixed = by((f, n) => f.status === "resolved" && f.last === n);
  return block("逐轮收敛", [
    ui.bars(labels, [{ label: "新开", values: found, tone: "warning" }, { label: "解决", values: fixed, tone: "success" }], { value: `待改 ${pending(d.ledger)} 条`, note: CONV_NOTE, empty: "还没有交过结果的轮" }),
  ], { key: DETAIL_KEY.conv, icon: "activity" });
}

const rank = (f: CrFinding) => (PENDING.has(f.status) ? 0 : ENDED.has(f.status) ? 2 : 1);

function findingRow(f: CrFinding): ViewRow {
  return {
    id: f.fp,
    title: clip(f.title),
    subtitle: `${f.path}:${f.line}`,
    value: FINDING[f.status],
    tone: PENDING.has(f.status) ? "warning" : "muted",
    dim: ENDED.has(f.status),
    facts: [ui.cell("跟踪号", f.track), ui.cell("首见", `第 ${f.first} 轮`)],
    ...(f.url ? { lead: { icon: "message-square" }, links: [{ label: "跳到 GitHub 行评", url: f.url }] } : {}),
  };
}

/** 发现按 必须改 / 建议改 / 顺手 分三组, 组头带待改数 (档位色) 与总数; 待改在前, 已解决变淡排后。 */
function findNode(d: DetailData): ViewNode {
  const groups = SEVERITIES.flatMap((s) => {
    const list = d.ledger.filter((f) => f.severity === s).sort((a, b) => rank(a) - rank(b) || a.first - b.first);
    if (!list.length) return [];
    const open = pending(list);
    return [ui.group(SEVERITY[s].text, [ui.list(list.slice(0, MAX_VIEW_LIST).map(findingRow))], { badge: ui.badge(`待改 ${open}`, open ? SEVERITY[s].tone : "success"), count: `共 ${list.length} 条` })];
  });
  return ui.section(`发现 · ${d.ledger.length}`, groups.length ? groups : [ui.empty("还没有发现")], { key: DETAIL_KEY.find });
}

export const DETAIL_BLOCKS: Record<DetailKey, (d: DetailData) => ViewNode> = {
  [DETAIL_KEY.head]: head,
  [DETAIL_KEY.rounds]: roundsNode,
  [DETAIL_KEY.conv]: convNode,
  [DETAIL_KEY.find]: findNode,
};

/** 台账详情要的数据: 一次读 run 与仓库, 再读各轮与台账; 没有记录回 null。 */
export async function detailData(store: ReviewStore, k: CrRunKey): Promise<DetailData | null> {
  const [run, repo] = await Promise.all([store.run(k), store.repo(k.uid, k.repo)]);
  if (!run) return null;
  const [rounds, ledger] = await Promise.all([store.rounds(k), store.ledger(k)]);
  return { run, repo, rounds, ledger };
}

export const missing = (k: CrRunKey): ViewNode[] => [ui.empty(`${prName(k)} 还没有评审记录`), ui.actions([ui.action(CR_VIEW_CALL.home, "返回", { icon: "layers" })])];
