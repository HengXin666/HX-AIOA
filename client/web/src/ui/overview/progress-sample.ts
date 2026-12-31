import type { AgentBoardRow, Topic } from "@hx-aioa/protocol";
import SAMPLE from "../../../../../protocol/fixtures/global-progress/sample.json";

// 全局进展的样例 (#2216): 议题 #31327 图例 v1 用的 25 件真实在途事项 (2026-12-28 02:55 快照), 截图入口与自测共用
// state / delivery (#2423): 当时 "现在" 一栏的说法一次性折成的结构化字段, 全局进展只读它们
type Item = { id: number; title: string; who: string; run: boolean; now: string; links: Topic["links"]; state?: Topic["state"]; delivery?: Topic["delivery"] };
export const PROGRESS_ROOM = "demo";

export function sampleTopics(now: number): Topic[] {
  return (SAMPLE as Item[]).map((x, i) => ({
    id: x.id,
    room: PROGRESS_ROOM,
    title: x.title,
    status: "open",
    card: { goal: "", now: x.now, refs: [] },
    links: x.links,
    by: "u1",
    at: now - 86_400_000,
    last: now - i * 600_000,
    count: 10,
    collected: [],
    people: [{ id: `ctx:${x.id}`, name: x.who, agent: true }],
    ...(x.state ? { state: x.state } : {}),
    ...(x.delivery ? { delivery: x.delivery } : {}),
  }));
}

export function sampleBoard(now: number): AgentBoardRow[] {
  return (SAMPLE as Item[]).filter((x) => x.run).map((x) => ({ id: `ctx:${x.id}`, name: x.who, state: "working", group: "working", label: "工作中", channel: PROGRESS_ROOM, topic: x.id, at: now }));
}
