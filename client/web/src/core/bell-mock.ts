import type { Envelope, OverviewItem, TaskSnapshot } from "@hx-aioa/protocol";
import type { BellInput, ChatAlert } from "./bell-model";

// 铃铛 (#270) 的假数据: 截图 harness 与 bell-model.check.ts 共用
const NOW = Date.now();
const MIN = 60_000;

type Level = "critical" | "warning" | "normal" | "info";
const ev = (id: string, src: string, title: string, severity: Level, ago: number, extra: Partial<Envelope> = {}, summary?: string): OverviewItem => ({
  ev: { id, seq: 0, ts: NOW - ago * MIN, kind: "event", source: { id: src, name: src }, priority: "happening", data: { title, severity, summary }, ...extra } as Envelope,
  count: 1,
  ids: [id],
});

export const MOCK_CI_CHANNEL = "CI 群";

export const MOCK_ITEMS: OverviewItem[] = [
  ev("e1", "主机探针", "vps-1 磁盘 93%", "critical", 3, { priority: "need_me", subject: "vps-1" }, "/ 分区剩 2.1 GB"),
  ev("e2", "GitHub", "CI 失败: HX-AIOA main", "warning", 18, { channel: MOCK_CI_CHANNEL, seq: 812 }, "截图任务"),
  ev("e3", "GitHub", "PR #403 已合并", "normal", 40),
  ev("e4", "Uptime Kuma", "nas-01 的 SMB 响应慢", "warning", 25, { subject: "nas-01" }, "平均 1.8 秒"),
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

export const MOCK_BELL: BellInput = { items: MOCK_ITEMS, waiting: MOCK_WAITING, chats: MOCK_CHATS, channelOf: (e) => e.channel ?? null };
