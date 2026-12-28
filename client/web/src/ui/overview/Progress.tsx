import {
  GLOBAL_PROGRESS_TITLE,
  POINT_GLOBAL_PROGRESS,
  PROGRESS_EFFECT_LABEL,
  PROGRESS_LANES,
  PROGRESS_LANE_HINT,
  PROGRESS_LANE_LABEL,
  PROGRESS_STAGES,
  extLinkOf,
  globalProgress,
  type GlobalProgress,
  type ProgressEffect,
  type ProgressLane,
  type ProgressRow,
  type StageCell,
  type TopicLink,
} from "@hx-aioa/protocol";
import { useEffect, useMemo, useState } from "react";
import { useChats } from "../../app/hooks";
import { link } from "../../app/router";
import { titleOf } from "../../core/chats";
import { linkLabel } from "../../core/topic-model";
import { topics, useTopics } from "../../core/topics";
import { topicHref } from "../chat/topic/parts";
import { ago } from "../chat/agent-status";
import { KitBlock, KitChips, KitExtLink, KitLoading, KitQuiet, KitRow, KitRowGroup, KitStats, type KitBadge, type KitTone } from "../kit";
import { PageHeader } from "../kit/Panes";
import { useAgentBoard } from "../shell/AgentBoard";

// 全局进展整页 (#2216, 图例 A 按状态分道, 切点 ui.overview.progress 的 core 是协议 globalProgress): #/overview/progress/<群>
// 数据只用议题列表 (打开时读一次, 之后跟 ev 帧) 与 presence 推送的在干活, 不轮询, 不加接口
const ROOM_KEY = "aioa.progress.room";
const LANE_TONE: Record<ProgressLane, KitTone> = { run: "success", idle: "warning", verify: "primary", hold: "muted" };
const EFFECT_TONE: Record<ProgressEffect, KitTone> = { measured: "success", pending: "primary", none: "danger" };
const CELL = ["bg-sem-border", "bg-sem-success", "bg-sem-danger"] as const;
const WAIT_ME = "卡在你";

function Stage({ cells }: { cells: StageCell[] }) {
  const at = cells.lastIndexOf(1);
  return (
    <span className="flex items-center gap-1" aria-label={`阶段 ${at >= 0 ? PROGRESS_STAGES[at] : "未派"}`} data-progress-stage={cells.join("")}>
      {cells.map((c, i) => (
        <span key={PROGRESS_STAGES[i]} title={PROGRESS_STAGES[i]} className={`h-1.5 w-8 rounded-sm ${CELL[c]}`} />
      ))}
      <span className="ml-1 text-xs text-sem-text-muted">{at >= 0 ? PROGRESS_STAGES[at] : "未派"}</span>
    </span>
  );
}

function Links({ list }: { list: TopicLink[] }) {
  if (!list.length) return <span className="text-xs text-sem-text-muted">无 issue / PR</span>;
  return (
    <span className="relative z-10 flex flex-wrap gap-x-3 gap-y-1">
      {list.map((l) => {
        const v = extLinkOf(l.url);
        return v ? <KitExtLink key={l.url} value={v} /> : <span key={l.url} className="text-xs">{linkLabel(l)}</span>;
      })}
    </span>
  );
}

function Row({ r }: { r: ProgressRow }) {
  const t = r.topic;
  const who = r.who ? `${r.who.name}${r.who.working ? "" : " (空闲)"}` : "没有负责人";
  const badges: KitBadge[] = [{ text: PROGRESS_EFFECT_LABEL[r.effect], tone: EFFECT_TONE[r.effect] }];
  if (r.waitMe) badges.unshift({ text: WAIT_ME, tone: "warning" });
  return (
    <KitRow
      lines={3}
      title={`议题#${t.id} ${t.title}`}
      sub={[who, r.now ? `${r.block ? "卡: " : "现在: "}${r.now}` : "", r.who?.text ?? ""].filter(Boolean).join(" · ")}
      badges={badges}
      value={ago(t.last)}
      href={topicHref(t.room, t.id)}
      attrs={{ "data-progress-lane": r.lane, "data-progress-topic": String(t.id) }}
      below={
        <span className="flex flex-col gap-1">
          <Stage cells={r.stage} />
          <Links list={[...r.issues, ...r.prs]} />
        </span>
      }
    />
  );
}

/** 图例 A: 顶上一排数字, 卡在你一段, 下面四道 (真在干 / 空闲 / 待实测 / 暂停) 每件一行。 */
export function ProgressBoard({ p }: { p: GlobalProgress }) {
  const mine = p.rows.filter((r) => r.waitMe);
  return (
    <div className="flex flex-col gap-4" data-point={POINT_GLOBAL_PROGRESS}>
      <KitStats
        items={[
          { label: "进行中议题", value: p.open },
          ...PROGRESS_LANES.map((l) => ({ label: PROGRESS_LANE_LABEL[l], value: p.count[l], tone: LANE_TONE[l] })),
          { label: `并行目标 · 差 ${Math.max(0, p.goal - p.count.run)} 路`, value: `${p.count.run}/${p.goal}`, tone: "danger" as const },
          { label: WAIT_ME, value: p.waitMe, tone: "warning" as const },
        ]}
      />
      {mine.length > 0 && (
        <KitBlock title={WAIT_ME} count={mine.length} hint="等你点头或给口径">
          <KitRowGroup>
            {mine.map((r) => (
              <KitRow key={r.topic.id} size="sm" title={`议题#${r.topic.id} ${r.topic.title}`} sub={r.now} href={topicHref(r.topic.room, r.topic.id)} />
            ))}
          </KitRowGroup>
        </KitBlock>
      )}
      {PROGRESS_LANES.map((l) => (
        <KitBlock key={l} title={PROGRESS_LANE_LABEL[l]} count={p.count[l]} hint={PROGRESS_LANE_HINT[l]}>
          <KitRowGroup empty="没有">
            {p.rows
              .filter((r) => r.lane === l)
              .map((r) => (
                <Row key={r.topic.id} r={r} />
              ))}
          </KitRowGroup>
        </KitBlock>
      ))}
    </div>
  );
}

function useRoom(path: string[]): [string | undefined, (c: string) => void, { value: string; label: string }[]] {
  const { chats: list } = useChats();
  const groups = useMemo(() => list.filter((c) => c.view !== "mail" && (c.members ?? 0) > 1).map((c) => ({ value: c.channel, label: titleOf(c) })), [list]);
  const pick = path[1] ?? localStorage.getItem(ROOM_KEY) ?? groups[0]?.value;
  const set = (c: string) => {
    localStorage.setItem(ROOM_KEY, c);
    location.hash = link("overview", "progress", c);
  };
  return [pick, set, groups];
}

/** 整页: 选群 (记本机), 读这个群的议题列表一次, 在干活跟 presence 推送。 */
export function ProgressPage({ path }: { path: string[] }) {
  const [room, setRoom, groups] = useRoom(path);
  const [err, setErr] = useState("");
  useTopics();
  const board = useAgentBoard();
  useEffect(() => {
    if (room && !topics.list(room)) topics.load(room, false).catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  }, [room]);
  const list = room ? topics.list(room) : undefined;
  const p = useMemo(() => (list ? globalProgress({ topics: list.topics, board: board.rows }) : undefined), [list, board]);
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <PageHeader title={GLOBAL_PROGRESS_TITLE} back={link("overview")} />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6 [&>*]:shrink-0">
        {groups.length > 1 && room && <KitChips label="群" wrap value={room} options={groups} onChange={(c) => c && setRoom(c)} />}
        {err ? <KitQuiet>{err}</KitQuiet> : !room ? <KitQuiet>还没有多人群</KitQuiet> : p ? <ProgressBoard p={p} /> : <KitLoading />}
      </div>
    </div>
  );
}
