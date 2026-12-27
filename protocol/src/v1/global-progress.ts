import type { AgentBoardRow } from "./agent-board";
import type { Topic, TopicLink } from "./topic";

// 全局进展 (#2216, 议题 #31327): 一个群全部进行中议题一处看, 谁在干, 干到哪, 卡在哪, 效果怎么验; 图例 A (按状态分道) 主人 2026-12-28 定
// 切点 ui.overview.progress: 入参 GlobalProgressIn, 结果 GlobalProgress; core: globalProgress
export const POINT_GLOBAL_PROGRESS = "ui.overview.progress";
export const GLOBAL_PROGRESS_TITLE = "全局进展";
export const GLOBAL_PROGRESS_GOAL = 20;

export type ProgressLane = "run" | "idle" | "verify" | "hold";
export const PROGRESS_LANES: readonly ProgressLane[] = ["run", "idle", "verify", "hold"];
export const PROGRESS_LANE_LABEL: Record<ProgressLane, string> = { run: "真在干", idle: "空闲 · 待续派", verify: "已修 · 待实测", hold: "暂停 · 等口径" };
export const PROGRESS_LANE_HINT: Record<ProgressLane, string> = { run: "最新负责人在跑", idle: "有下一步, 没人在跑", verify: "代码合了, 差线上实测才结单", hold: "不计入并行分母" };
export const PROGRESS_STAGES = ["派活", "开工", "PR", "合入", "部署", "实测"] as const;
// 0 未到, 1 到了, 2 卡在这一格
export type StageCell = 0 | 1 | 2;
export type ProgressEffect = "measured" | "pending" | "none";
export const PROGRESS_EFFECT_LABEL: Record<ProgressEffect, string> = { measured: "有数字", pending: "待实测", none: "未验" };

// 议题卡 "现在" 一栏的字眼 (core 的推断, 插件可整个换掉)
const HOLD = /暂停|等口径|拒接|搁置/;
const WAIT_ME = /等\s*(你|主人|Heng_?Xin)|点头|确认前|待确认|放行/i;
const BLOCK = /卡在|卡住|阻塞|unauthorized|失败|等/i;
const MERGED = /已合|合入|squash|merged/i;
const DEPLOYED = /部署|上线|发版|发布|android-\d|cli-v\d/i;
const TESTED = /实测(通过|过了|已)|已实测|已验|回填/;
const NUMBER = /\d+\s*(→|->|次|行|%|GB)/;
const VERIFY = /待实测|差.{0,8}实测|待结单|实测后结单/;

export type ProgressWho = { id: string; name: string; working: boolean; text?: string; at?: number };
export type ProgressRow = {
  topic: Topic;
  lane: ProgressLane;
  who?: ProgressWho;
  issues: TopicLink[];
  prs: TopicLink[];
  stage: StageCell[];
  now: string;
  block?: string;
  waitMe: boolean;
  effect: ProgressEffect;
};
export type GlobalProgress = { rows: ProgressRow[]; count: Record<ProgressLane, number>; open: number; waitMe: number; goal: number };
export type GlobalProgressIn = { topics: readonly Topic[]; board: readonly AgentBoardRow[]; goal?: number };

function whoOf(t: Topic, board: readonly AgentBoardRow[]): ProgressWho | undefined {
  const mine = board.filter((r) => r.topic === t.id && r.channel === t.room);
  const run = mine.find((r) => r.group === "working");
  if (run) return { id: run.id, name: run.name, working: true, ...(run.text ? { text: run.text } : {}), ...(run.at ? { at: run.at } : {}) };
  // 只认最新一位: 参与者按第一次出现排, 最后一个 Agent 就是最近接手的
  const last = [...(t.people ?? [])].reverse().find((p) => p.agent);
  return last ? { id: last.id, name: last.name, working: false } : undefined;
}

function stageOf(t: Topic, who: ProgressWho | undefined, text: string, blocked: boolean): StageCell[] {
  const has = (k: string) => t.links.some((l) => l.kind === k);
  const got = [!!who || (t.people ?? []).some((p) => p.agent), !!who?.working || has("issue") || has("pr"), has("pr"), MERGED.test(text), DEPLOYED.test(text), TESTED.test(text)];
  const reach = got.lastIndexOf(true);
  const cells: StageCell[] = got.map((_, i) => (i <= reach ? 1 : 0));
  if (blocked && reach + 1 < cells.length) cells[reach + 1] = 2;
  return cells;
}

/** 进行中议题逐件一行, 按状态分道; 状态与阶段从桥接在干活, 议题卡 "现在" 与关联链接推出, 都是切点 core, 可被插件换掉。 */
export function globalProgress(x: GlobalProgressIn): GlobalProgress {
  const rows = x.topics
    .filter((t) => t.status === "open")
    .map((t): ProgressRow => {
      const now = (t.card.now ?? "").trim();
      const text = [now, t.card.conclusion ?? ""].join(" ");
      const who = whoOf(t, x.board);
      const hold = HOLD.test(now);
      const tested = TESTED.test(text);
      const verify = !hold && !who?.working && VERIFY.test(now) && !tested;
      const lane: ProgressLane = hold ? "hold" : who?.working ? "run" : verify ? "verify" : "idle";
      const blocked = BLOCK.test(now) || WAIT_ME.test(now);
      const effect: ProgressEffect = NUMBER.test(text) && tested ? "measured" : MERGED.test(text) ? "pending" : "none";
      return {
        topic: t,
        lane,
        ...(who ? { who } : {}),
        issues: t.links.filter((l) => l.kind === "issue"),
        prs: t.links.filter((l) => l.kind === "pr"),
        stage: stageOf(t, who, text, blocked),
        now,
        ...(blocked ? { block: now } : {}),
        waitMe: WAIT_ME.test(now),
        effect,
      };
    });
  const order = (r: ProgressRow) => PROGRESS_LANES.indexOf(r.lane);
  rows.sort((a, b) => order(a) - order(b) || b.topic.last - a.topic.last);
  const count = { run: 0, idle: 0, verify: 0, hold: 0 };
  for (const r of rows) count[r.lane] += 1;
  return { rows, count, open: rows.length, waitMe: rows.filter((r) => r.waitMe).length, goal: x.goal ?? GLOBAL_PROGRESS_GOAL };
}

/** 顶栏一句: "进行中 25 · 真在干 13/20 · 卡在你 8"。 */
export const progressSummary = (p: GlobalProgress): string => `进行中 ${p.open} · 真在干 ${p.count.run}/${p.goal} · 卡在你 ${p.waitMe}`;
