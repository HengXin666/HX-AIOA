// 铃铛两道 (#270) 自测: node --import tsx src/core/bell-model.check.ts (不进应用包)
import { DM_PROJECT_ID } from "@hx-aioa/protocol";
import { bellModel, bellTotal, dataLane } from "./bell-model";
import { MOCK_BELL, MOCK_CI_CHANNEL } from "./bell-mock";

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
console.log("bell-model 13 项通过");
