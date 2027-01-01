import { MENTION_ALL, type ChatMeta, type Envelope, type OverviewItem, type TaskSnapshot } from "@hx-aioa/protocol";
import { atMeChats, type BellInput, type ChatAlert, type ChatSource } from "./bell-model";
import { badgeFor } from "./badge";
import { notifyView, type Message } from "./notify-model";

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

// 噪音假数据 (#1149): 照调查报告第 4 节那组, 会话行走真实的 notifyView 判定, ?mock=bell&noise 与 bell-model.check.ts 共用
export const NOISE_ME = "u_owner";
const NOISE_BOT = "s_patrol";
export const NOISE_APPROVAL = "self:u_owner:approval";
const NOISE_TODO = "家务群";
const NOISE_MAIL = "邮件";
export const NOISE_CI = "GitHub";
const NOISE_JOINED = "巡检群";
const NOISE_PATROL = "日报群";
export const NOISE_AT = "发布群";

type NoiseMsg = { src: { id: string; name: string; type?: string }; text: string; priority?: "need_me" | "happening"; by?: string; mentions?: string[]; severity?: Level };
let noiseSeq = 100;
const noiseMsg = (channel: string, m: NoiseMsg, ago: number): Message =>
  ({ id: `n${++noiseSeq}`, seq: noiseSeq, ts: NOW - ago * MIN, kind: "event", channel, source: m.src, priority: m.priority ?? "happening", data: { title: m.text, severity: m.severity ?? "normal" }, ...(m.by ? { by: m.by } : {}), ...(m.mentions ? { mentions: m.mentions } : {}) }) as Message;
const ME_BOT = { id: NOISE_BOT, name: "巡检", type: "agent" };

// 每个群里还没读的消息: 真 @我, 项目审批, 待办, 验证码, CI, 巡群 "已接入", 巡群正常输出
export const NOISE_THREADS: Record<string, Message[]> = {
  [NOISE_AT]: [noiseMsg(NOISE_AT, { src: { id: "user:u_jie", name: "阿杰", type: "user" }, by: "u_jie", text: "@恒心 v0.9 的 release notes 帮看一眼", mentions: [NOISE_ME] }, 5)],
  [NOISE_APPROVAL]: [noiseMsg(NOISE_APPROVAL, { src: { id: "system:project-approval", name: "项目审批" }, by: "u_zhang", priority: "need_me", text: "项目审批: 产品组" }, 6)],
  [NOISE_TODO]: [noiseMsg(NOISE_TODO, { src: { id: "plugin:todo", name: "待办" }, priority: "need_me", text: "待办提醒: 交房租" }, 7)],
  [NOISE_MAIL]: [noiseMsg(NOISE_MAIL, { src: { id: "mail:inbox", name: "邮件", type: "mail" }, priority: "need_me", text: "验证码 123456" }, 9)],
  [NOISE_CI]: [noiseMsg(NOISE_CI, { src: { id: "probe:gh", name: "GitHub", type: "github" }, priority: "need_me", severity: "warning", text: "[HX-AIOA] CI build @main: failure" }, 11)],
  [NOISE_JOINED]: [noiseMsg(NOISE_JOINED, { src: ME_BOT, text: "巡检 已接入" }, 12)],
  [NOISE_PATROL]: [noiseMsg(NOISE_PATROL, { src: ME_BOT, text: "今日巡检: 3 个群没有新动静" }, 14)],
};
const NOISE_TITLES: Record<string, string> = { [NOISE_APPROVAL]: "项目审批" };
export const NOISE_METAS: ChatMeta[] = Object.keys(NOISE_THREADS).map((channel) => ({ channel, title: NOISE_TITLES[channel] ?? channel, read: 0, updated: NOW }));
// 主人账号, 全局没开 "所有消息都提醒", 群都没设提醒 (默认档)
export const NOISE_NV = notifyView({ view: { workspaces: [], projects: [], stars: [] }, chats: NOISE_METAS, all: false, me: { uid: NOISE_ME, owner: true } });

// 总览各层: 审批是成员发的 need_me (协作), 待办 / 验证码是推送源 need_me (数据道, 普通级不成行), CI 是数据道告警
const feedOf = (m: Message): OverviewItem => ({ ev: m as Envelope, count: 1, ids: [m.id] });
export const NOISE_ITEMS: OverviewItem[] = [NOISE_APPROVAL, NOISE_TODO, NOISE_MAIL, NOISE_CI].map((ch) => feedOf(NOISE_THREADS[ch]![0]!));
export const NOISE_WAITING: TaskSnapshot[] = [{ id: "t7", title: "切流量", agent: "Codex", state: "waiting", updated: NOW - 3 * MIN, prompt: { question: "切流量?", options: [] } } as unknown as TaskSnapshot];
export const NOISE_TASK_CHANNEL: Record<string, string> = { t7: NOISE_AT };
const last = (ch: string): Message => NOISE_THREADS[ch]!.at(-1)!;
export const NOISE_SOURCES: ChatSource[] = NOISE_METAS.map((c) => ({ chat: c, title: c.title!, msgs: NOISE_THREADS[c.channel]!, preview: (last(c.channel).data as { title: string }).title, ts: last(c.channel).ts }));
const atMe = (m: Message): boolean => Boolean(m.mentions?.some((x) => x === NOISE_ME || x === MENTION_ALL));
export const NOISE_CHATS: ChatAlert[] = atMeChats(NOISE_SOURCES, NOISE_ME, (c, msgs) => badgeFor(c, msgs, NOISE_NV, NOISE_ME).alerts, atMe);
export const NOISE_BELL: BellInput = { items: NOISE_ITEMS, waiting: NOISE_WAITING, chats: NOISE_CHATS, channelOf: (e) => e.channel ?? null, taskChannel: NOISE_TASK_CHANNEL };
