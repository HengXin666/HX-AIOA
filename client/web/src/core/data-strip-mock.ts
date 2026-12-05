import type { CfUsage, GithubDailyResult, HostCard, PluginView, SpaceData, SpaceWithState } from "@hx-aioa/protocol";
import { bellModel } from "./bell-model";
import { MOCK_BELL, MOCK_METRICS } from "./bell-mock";
import type { StripInput } from "./data-strip";

// 铃铛数据道 (#426) 的假数据: 截图 harness 与 data-strip.check.ts 共用; quiet 是一条告警都没有的情形
const NOW = Date.now();
const MIN = 60_000;
const PUSH = { mode: "push" } as const;

const host = (subject: string, online: boolean, values: Record<string, number>, ago = 0.5): HostCard => ({
  subject,
  online,
  seen: NOW - (online ? ago : 40) * MIN,
  info: { hostname: subject },
  last: { ts: NOW - (online ? ago : 40) * MIN, values },
  avail: 99.8,
});

const cf = (doWrites: number): CfUsage => ({
  configured: true,
  at: NOW - 6 * MIN,
  items: [
    { key: "req", label: "Workers 请求", used: 23_000, limit: 100_000, unit: "" },
    { key: "dow", label: "DO 写入", used: doWrites, limit: 100_000, unit: "" },
    { key: "kvr", label: "KV 读", used: 12_000, limit: 100_000, unit: "" },
  ],
});

const github: GithubDailyResult = {
  login: "HengXin666",
  days: [3, 5, 0, 8, 12, 6, 4, 9, 14, 7, 11, 5, 13, 6].map((commits, i) => ({ day: `d${i}`, start: NOW - (13 - i) * 86_400_000, commits, pushes: 0, prOpened: 0, prMerged: 0, prClosed: 0, issueOpened: 0, issueClosed: 0, reviews: 0, comments: 0 })),
  openPrs: 3,
  openIssues: 9,
  streak: 12,
  syncedAt: NOW - 4 * MIN,
};

const servers: SpaceWithState = {
  id: "servers",
  title: "服务器",
  icon: "server",
  origin: "beszel",
  kpi: ["nas-cpu", "nas-disk"],
  state: {},
  panels: [
    {
      id: "nas",
      title: "NAS",
      refresh: { mode: "interval", everySec: 60 },
      items: [
        { id: "nas-temp", type: "value", title: "温度", bind: [{ subject: "nas-01", field: "temp" }] },
        { id: "nas-cpu", type: "sparkline", title: "CPU", question: "忙不忙", bind: [{ subject: "nas-01", field: "cpu" }], props: { warn: 70, crit: 90 } },
        { id: "nas-disk", type: "ring", title: "磁盘", question: "满了没", bind: [{ subject: "nas-01", field: "disk" }], props: { warn: 85 } },
      ],
    },
  ],
};
const serverData = (stale: boolean, disk: number): SpaceData => {
  const ts = NOW - (stale ? 20 : 0.5) * MIN;
  return {
    id: "servers",
    generatedAt: NOW,
    events: [],
    values: [
      { subject: "nas-01", field: "temp", value: 48, ts, unit: "°C" },
      { subject: "nas-01", field: "cpu", value: 34, ts, unit: "%" },
      { subject: "nas-01", field: "disk", value: disk, ts, unit: "%" },
    ],
  };
};

const cloudAgent: SpaceWithState = { id: "widgets:hengxin666.cloud-agent", title: "云 Agent", icon: "bot", updated: NOW - 3 * 60 * MIN, state: {}, panels: [{ id: "ca", title: "云 Agent", refresh: PUSH, items: [{ id: "ca", type: "cloud_agent" }] }] };

const priceView = (loginLost: boolean): PluginView => ({
  v: 1,
  nodes: [
    ...(loginLost ? [{ t: "banner" as const, tone: "warning" as const, title: "京东采集", text: "登录失效, 重新扫码后恢复" }] : []),
    {
      t: "stats",
      items: [
        { label: "追踪", value: "18" },
        { label: "今日降价", value: "3" },
        { label: "到价", value: "1" },
      ],
    },
    { t: "list", rows: [{ id: "a", title: "RTX 5070", value: "¥4299", delta: { text: "↓ ¥200", tone: "success" }, spark: [4599, 4499, 4499, 4399, 4299] }] },
  ],
});
const metroView: PluginView = { v: 1, kpi: [{ label: "下一班", value: "4 分钟", delta: { text: "准点", tone: "success" } }, { label: "拥挤", value: "中" }], nodes: [{ t: "stats", items: [{ label: "别的", value: "x" }] }] };
const hxoaView: PluginView = { v: 1, nodes: [{ t: "text", text: "工作区与令牌管理" }] };

export function mockStripInput(quiet: boolean): StripInput {
  return {
    hosts: [host("nas-01", true, { cpu: 12, mem: 63, disk: 82 }), host("vps", quiet, { cpu: 4, mem: 41, disk: 37 })],
    metrics: MOCK_METRICS,
    cf: { data: cf(quiet ? 41_000 : 86_000) },
    github: { data: github },
    spaces: [
      { space: servers, data: { data: serverData(!quiet, quiet ? 62 : 88) }, series: { "nas-01|cpu": [20, 28, 25, 31, 34] } },
      { space: cloudAgent, data: { data: { id: cloudAgent.id, generatedAt: NOW, values: [], events: [] } } },
    ],
    pages: [
      { mount: { id: "board", plugin: "hengxin666.mmb", view: "hengxin666.mmb.board", title: "价格看板", icon: "tag" }, view: { data: priceView(!quiet) } },
      { mount: { id: "metro", plugin: "hengxin666.metro", view: "hengxin666.metro.page", title: "地铁", icon: "clock" }, view: { data: metroView } },
      { mount: { id: "hxoa", plugin: "hengxin666.hxoa", view: "hengxin666.hxoa.page", title: "HX-OA 管理", icon: "layers" }, view: { data: hxoaView } },
    ],
    events: quiet ? [] : bellModel(MOCK_BELL).data.flatMap((g) => g.items),
  };
}
