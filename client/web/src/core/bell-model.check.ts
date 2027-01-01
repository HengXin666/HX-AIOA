// 铃铛两道 (#270) 自测: node --import tsx src/core/bell-model.check.ts (不进应用包)
import { DM_PROJECT_ID, navHref, type Envelope, type NavTarget, type TaskSnapshot } from "@hx-aioa/protocol";
import { waitingOf } from "../ui/chat/chat-tasks";
import { bellModel, bellTotal, dataLane, type ChatAlert } from "./bell-model";
import { badgeFor } from "./badge";
import { MOCK_BELL, MOCK_CI_CHANNEL, NOISE_AT, NOISE_APPROVAL, NOISE_BELL, NOISE_ME, NOISE_NV, NOISE_SOURCES, NOISE_WAITING } from "./bell-mock";

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const DEV = "j:dev";
const ids = (l: { alerts: { id: string }[] }) => l.alerts.map((d) => d.id);

const m = bellModel(MOCK_BELL);
ok(same(m.collab.map((c) => `${c.kind}:${c.id}`).sort(), ["chat:发布群", "event:e5", "task:t1"]), "协作: 任务, 成员发的 need_me, @我 的会话");
ok(m.data[0]?.group === "主机探针", "critical 所在的来源置顶");
ok(m.events.find((d) => d.id === "e2")?.seq === 812, "事件带上群里的序号, 点开跳到那条消息");

const all = dataLane(m.events, DM_PROJECT_ID, () => DM_PROJECT_ID);
ok(same(ids(all), ["e1", "e2", "e4"]), "数据道只列严重 / 警告, 严重在前, 普通事件与报告不出");
ok(all.overview && all.badge === 1, "私聊里接全局总览, 标签数 = 没确认的严重数");
ok(bellTotal(m, all) === 4, "铃铛角标: 协作 3 + 未确认 critical 1");

const projectOf = (ch: string) => (ch === MOCK_CI_CHANNEL ? DEV : null);
ok(same(ids(dataLane(m.events, DM_PROJECT_ID, projectOf)), ["e1", "e4"]), "私聊不列别的项目里的群的告警");
const dev = dataLane(m.events, DEV, projectOf);
ok(same(ids(dev), ["e2"]) && !dev.overview && dev.badge === 0, "项目里只列本项目的告警, 不接总览");
ok(bellTotal(m, dev) === 3, "项目里铃铛角标不计别的项目的严重事件");
const qa = dataLane(m.events, "j:qa", projectOf);
ok(qa.alerts.length === 0 && !qa.overview, "项目里没有告警就是空的");

// 线上 channelOf 是 groupOf: 没写 channel 的事件按来源名归群; 那个群不在任何项目里 (projectOf 为 null) 时归私聊, 不能哪个视图都看不到 (#583)
const g = bellModel({ ...MOCK_BELL, channelOf: (e) => e.channel ?? e.source.name });
ok(same(ids(dataLane(g.events, DM_PROJECT_ID, projectOf)), ["e1", "e4"]), "来源群不在任何项目里的告警在私聊里看得到");
ok(same(ids(dataLane(g.events, DEV, projectOf)), ["e2"]), "项目里不列不在本项目的来源群的告警");
const probeInDev = (ch: string) => (ch === "主机探针" ? DEV : projectOf(ch));
ok(same(ids(dataLane(g.events, DEV, probeInDev)), ["e1", "e2"]) && same(ids(dataLane(g.events, DM_PROJECT_ID, probeInDev)), ["e4"]), "来源群放进了项目就只在那个项目里");

// #1149 噪音: 改前 use-bell 只看 badge().alerts > 0, 9 条; 改后会话行只收真 @我, 3 条
const before: ChatAlert[] = NOISE_SOURCES.filter((s) => badgeFor(s.chat, s.msgs, NOISE_NV, NOISE_ME).alerts > 0).map((s) => ({ channel: s.chat.channel, title: s.title, preview: s.preview, ts: s.ts }));
const was = bellModel({ ...NOISE_BELL, chats: before });
const now = bellModel(NOISE_BELL);
const kinds = (l: { kind: string }[]) => l.map((c) => c.kind).sort().join();
ok(was.collab.length === 9 && kinds(was.collab) === "chat,chat,chat,chat,chat,chat,chat,event,task", "改前: 协作道 9 条, 其中 7 条 有人 @我");
ok(now.collab.length === 3 && same(now.collab.map((c) => `${c.kind}:${c.id}`).sort(), [`chat:${NOISE_AT}`, `event:${now.collab.find((c) => c.kind === "event")!.id}`, "task:t7"]), "改后: 协作道 3 条, 真 @我, 等回答的任务, 项目审批");
ok(now.collab.find((c) => c.kind === "event")?.channel === NOISE_APPROVAL && !now.collab.some((c) => c.kind === "chat" && c.channel === NOISE_APPROVAL), "项目审批只剩事件行, 不再多一条 有人 @我");
const href = (k: string) => now.collab.find((c) => c.kind === k)!;
ok(href("chat").href === `#/chat/${encodeURIComponent(NOISE_AT)}/${NOISE_SOURCES.find((s) => s.chat.channel === NOISE_AT)!.msgs[0]!.seq}` && href("chat").go === "chat", "@我 行停在 @ 我的那一条");
ok(href("task").href === `#/chat/${encodeURIComponent(NOISE_AT)}` && href("task").go === "task", "任务去它所在的群, 不去总览");
ok(href("event").href === `#/chat/${encodeURIComponent(NOISE_APPROVAL)}/${href("event").seq}` && href("event").go === "chat", "事件没有 open 时去所在群的那条");
const lone = bellModel({ ...NOISE_BELL, taskChannel: {} });
ok(lone.collab.find((c) => c.kind === "task")?.href === "#/agent", "任务没有群时去 Agent 工作台");
const open: NavTarget = { to: "plugin", plugin: "example.todo", path: ["t9"] };
const withOpen = { ...NOISE_BELL.items[0]!, ev: { ...NOISE_BELL.items[0]!.ev, data: { title: "看一下", severity: "normal", open } } as Envelope };
const o = bellModel({ ...NOISE_BELL, items: [withOpen] }).collab.find((c) => c.kind === "event")!;
ok(o.href === navHref(open) && o.go === "open" && same(o.open, open), "事件带 data.open 时去它指的页");
const bad = { ...withOpen, ev: { ...withOpen.ev, data: { title: "x", severity: "normal", open: { to: "url", url: "http://x" } } } as Envelope };
ok(bellModel({ ...NOISE_BELL, items: [bad] }).collab.find((c) => c.kind === "event")!.go === "chat", "不合法的 open 退回去所在群");
const expired = { ...NOISE_WAITING[0]!, id: "t8", prompt: { question: "早就超时", options: [], expires: 1 } } as unknown as TaskSnapshot;
ok(waitingOf([...NOISE_WAITING, expired]).map((t) => t.id).join() === "t7", "已超时的等待不进铃铛");
console.log(`bell-model 23 项通过; #1149 噪音: 改前协作道 ${was.collab.length} 条, 改后 ${now.collab.length} 条`);
