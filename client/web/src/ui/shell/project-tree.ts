import type { ProjectView, WorkspaceView } from "@hx-aioa/protocol";

// 侧栏项目树 (左栏展开代替左上切换): 每个工作区默认只露 星标 + 当前 + 最近活跃的前几个, 其余收进 "更多"
export const TOP_PROJECTS = 3;

export type TreeSection = { workspace: WorkspaceView; shown: ProjectView[]; hidden: number; total: number };

/** 每个项目最近一次活动的时间: 取它名下群的最新消息 (没有消息用群的更新时间)。 */
export function projectActivity<C>(chats: readonly C[], keyOf: (c: C) => string, tsOf: (c: C) => number): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const c of chats) {
    const k = keyOf(c);
    const ts = tsOf(c);
    if (ts > (out.get(k) ?? 0)) out.set(k, ts);
  }
  return out;
}

/**
 * 折叠时露哪些: 星标与当前项目一定在; 不足 TOP_PROJECTS 个时按最近活跃补齐 (只补我加入的)。
 * 露出来的按工作区里的原顺序排, 不随消息跳动; 展开 (more) 时全部列出。
 */
export function treeSections(
  nodes: readonly { workspace: WorkspaceView; projects: ProjectView[] }[],
  stars: ReadonlySet<string>,
  current: string,
  activity: ReadonlyMap<string, number>,
  more: ReadonlySet<string>,
  top = TOP_PROJECTS,
): TreeSection[] {
  return nodes.map(({ workspace, projects }) => {
    const total = projects.length;
    if (more.has(workspace.id)) return { workspace, shown: projects, hidden: 0, total };
    const keep = new Set(projects.filter((p) => stars.has(p.id) || p.id === current).map((p) => p.id));
    const rest = projects
      .filter((p) => !keep.has(p.id) && p.role !== undefined)
      .sort((a, b) => (activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0) || a.ord - b.ord);
    for (const p of rest) {
      if (keep.size >= top) break;
      keep.add(p.id);
    }
    const shown = projects.filter((p) => keep.has(p.id));
    return { workspace, shown, hidden: total - shown.length, total };
  });
}
