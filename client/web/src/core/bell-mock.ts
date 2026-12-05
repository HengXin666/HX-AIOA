import type { Envelope, MetricLatest, OverviewItem, TaskSnapshot } from "@hx-aioa/protocol";
import type { BellInput, ChatAlert } from "./bell-model";

// 铃铛 (#270) 的假数据: 截图 harness 与 bell-model.check.ts 共用
const NOW = Date.now();
const MIN = 60_000;

const ev = (id: string, src: string, title: string, severity: "critical" | "warning" | "normal" | "info", ago: number, extra: Partial<Envelope> = {}): OverviewItem => ({
  ev: { id, seq: 0, ts: NOW - ago * MIN, kind: "event", source: { id: src, name: src }, priority: "happening", data: { title, severity }, ...extra } as Envelope,
  count: 1,
  ids: [id],
});

export const MOCK_ITEMS: OverviewItem[] = [
  ev("e1", "Uptime Kuma", "nas-01 的 SMB 掉线", "critical", 3, { priority: "need_me", subject: "nas-01" }),
  ev("e2", "GitHub", "CI 失败: android.yml #812", "warning", 12),
  ev("e3", "GitHub", "PR #403 已合并", "normal", 40),
  ev("e4", "Beszel", "vps 磁盘 86%", "warning", 25, { subject: "vps" }),
  ev("e5", "林木", "今晚 8 点前给评审意见", "normal", 8, { priority: "need_me", by: "u_lin", channel: "需求评审" }),
  {
    ev: { id: "r1", seq: 0, ts: NOW - 300 * MIN, kind: "report", source: { id: "daily", name: "日报" }, priority: "worth_reading", data: { title: "昨日 CF 用量报告" } } as Envelope,
    count: 1,
    ids: ["r1"],
  },
];

export const MOCK_WAITING: TaskSnapshot[] = [
  { id: "t1", title: "部署 v0.9", agent: "Codex", state: "waiting", updated: NOW - 2 * MIN, prompt: { question: "要把 v0.9 部署到生产吗", options: [] } } as unknown as TaskSnapshot,
];

export const MOCK_CHATS: ChatAlert[] = [{ channel: "发布群", title: "发布群", preview: "阿杰: @恒心 v0.9 的 release notes 帮看一眼", ts: NOW - 5 * MIN }];

export const MOCK_METRICS: Record<string, MetricLatest> = {
  "nas-01": { ts: NOW - MIN, values: { cpu: 12, mem: 63, disk: 82 }, units: { cpu: "%", mem: "%", disk: "%" } },
  vps: { ts: NOW - 2 * MIN, values: { cpu: 4, mem: 41 }, units: { cpu: "%", mem: "%" } },
  router: { ts: NOW - 2 * MIN, values: { cpu: 3, temp: 51 }, units: { cpu: "%", temp: "°C" } },
};

export const MOCK_BELL: BellInput = { items: MOCK_ITEMS, waiting: MOCK_WAITING, chats: MOCK_CHATS, channelOf: (e) => e.channel ?? null };
