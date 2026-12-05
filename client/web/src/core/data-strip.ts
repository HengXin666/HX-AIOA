import type { CfUsage, GithubDailyResult, HostCard, MetricLatest, PluginView, SpaceData, SpaceWithState } from "@hx-aioa/protocol";
import type { DataItem } from "./bell-model";
import { cfDraft, githubDraft, hostDraft, metricDraft, pageDraft, spaceDraft, type PageMount } from "./data-strip-derive";
import { assemble, type Fetched, type RowDraft, type StripRow } from "./data-strip-model";

// 铃铛数据道 (#426) 的输入: 客户端手上已有的全部数据来源; cf / github 为 null 表示这个账号看不到 (不出行)
export type StripInput = {
  hosts: HostCard[];
  metrics: Record<string, MetricLatest>;
  cf: Fetched<CfUsage> | null;
  github: Fetched<GithubDailyResult> | null;
  spaces: { space: SpaceWithState; data: Fetched<SpaceData>; series?: Record<string, number[]> }[];
  pages: { mount: PageMount; view: Fetched<PluginView> }[];
  events: DataItem[];
};

/** 来源顺序: 主机, 其余指标, CF, GitHub, 插件空间, 插件页面; 认不出归属的事件来源排在最后, 有告警的整体置顶。 */
export function stripRows(input: StripInput, now = Date.now()): StripRow[] {
  const hostIds = new Set(input.hosts.map((h) => h.subject));
  const drafts: (RowDraft | null)[] = [
    ...input.hosts.map((h) => hostDraft(h, now)),
    ...Object.entries(input.metrics)
      .filter(([s]) => !hostIds.has(s))
      .map(([s, m]) => metricDraft(s, m, now)),
    input.cf && cfDraft(input.cf),
    input.github && githubDraft(input.github),
    ...input.spaces.map((s) => spaceDraft(s.space, s.data, now, s.series)),
    ...input.pages.map((p) => pageDraft(p.mount, p.view)),
  ];
  return assemble(
    drafts.filter((d): d is RowDraft => d !== null),
    input.events,
  );
}
