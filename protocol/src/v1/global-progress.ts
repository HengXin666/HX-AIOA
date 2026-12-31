import type { AgentBoardRow } from "./agent-board";
import type { Topic, TopicLink } from "./topic";
import { TOPIC_PR_MERGED, TOPIC_TEST_FAILED, topicWaitCore } from "./topic-fields";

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

const delivered = (t: Topic, kind: string, ok: (state: string) => boolean = () => true) => (t.delivery ?? []).some((d) => d.kind === kind && ok(d.state));

/** 六格进度只读结构化字段 (#2423): 派活看负责人或 Agent 参与, PR / 合入 / 部署 / 实测读 delivery; 等主人或外部时卡在下一格。 */
function stageOf(t: Topic, who: ProgressWho | undefined, blocked: boolean): StageCell[] {
  const pr = t.links.some((l) => l.kind === "pr") || delivered(t, "pr");
  const merged = delivered(t, "pr", (s) => s === TOPIC_PR_MERGED) || delivered(t, "commit");
  const got = [!!t.owner || !!who || (t.people ?? []).some((p) => p.agent), !!who?.working || t.state === "doing" || t.links.some((l) => l.kind === "issue") || pr, pr, merged, delivered(t, "deploy"), delivered(t, "test", (s) => s !== TOPIC_TEST_FAILED)];
  const reach = got.lastIndexOf(true);
  const cells: StageCell[] = got.map((_, i) => (i <= reach ? 1 : 0));
  if (blocked && reach + 1 < cells.length) cells[reach + 1] = 2;
  return cells;
}

/** 进行中议题逐件一行, 按状态分道; 分道读 state (等主人 / 等外部进暂停, 待验收与已结进待实测), 阶段读 delivery, 都是切点 core, 可被插件换掉; 不解析 "现在"。 */
export function globalProgress(x: GlobalProgressIn): GlobalProgress {
  const rows = x.topics
    .filter((t) => t.status === "open")
    .map((t): ProgressRow => {
      const now = (t.card.now ?? "").trim();
      const who = whoOf(t, x.board);
      const wait = topicWaitCore(t);
      const lane: ProgressLane = wait ? "hold" : t.state === "verify" || t.state === "closed" ? "verify" : who?.working ? "run" : "idle";
      const tested = delivered(t, "test", (s) => s !== TOPIC_TEST_FAILED);
      const effect: ProgressEffect = tested ? "measured" : delivered(t, "pr", (s) => s === TOPIC_PR_MERGED) || delivered(t, "commit") ? "pending" : "none";
      return {
        topic: t,
        lane,
        ...(who ? { who } : {}),
        issues: t.links.filter((l) => l.kind === "issue"),
        prs: t.links.filter((l) => l.kind === "pr"),
        stage: stageOf(t, who, !!wait),
        now,
        ...(wait && now ? { block: now } : {}),
        waitMe: wait === "review",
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
