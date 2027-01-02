import type { BotRow } from "./BotBoard";
import { ago, cellsOf, issueOf, laneOf, listRows, stepOf, tally } from "./bot-list";

// #2215 Agent 看板一览: 分组判定, 第几步, issue 号, 顶栏计数, 近 3 小时格子
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const M = 60_000;
const now = Date.UTC(2026, 11, 27, 19);
const row = (o: Partial<BotRow>): BotRow => ({ id: o.label ?? "x", label: "x", state: "working", sessions: 1, attention: 0, running: false, last: new Date(now - M).toISOString(), today: { day: "d", ms: 0 }, ...o });

same(issueOf({ branch: "hxoa/agent-5b2f2c-4cd85cd4-i2215" }), "#2215", "分支尾巴取 issue");
same(issueOf({ branch: "hxoa/2-a708e7-b2c34463-i2149-backfill" }), "#2149", "issue 后还有后缀");
same(issueOf({ branch: "hxoa/xiaotu-ctx2" }), undefined, "没 -i 不猜");
same(stepOf({ step: "3/5" }), { at: 4, of: 5 }, "做完 3 步正在第 4 步");
same(stepOf({ step: "5/5" }), { at: 5, of: 5 }, "做完停在最后一步");
same(laneOf(row({ step: "2/4", blocked: "等主人选 ①②③ 选项" }), now), "wait", "卡点要主人拍板算等你确认");
same(laneOf(row({ step: "2/3", blocked: "Heng_Xin 叫停: 同议题已有人开工, 收手待命" }), now), "stuck", "叫停待命算卡住, 不是等确认");
same(laneOf(row({ step: "5/6", blocked: "需调度方派一次换议题复用" }), now), "stuck", "别人能解的卡算卡住");
same(laneOf(row({ attention: 2 }), now), "wait", "需要我的件算等你确认");
same(laneOf(row({ step: "1/4" }), now), "work", "刚动过在干");
same(laneOf(row({ step: "4/5", state: "idle", last: new Date(now - 30 * M).toISOString() }), now), "idle", "步骤没收尾 30 分钟没动静算空转");
same(laneOf(row({ step: "5/5", state: "idle", last: new Date(now - 30 * M).toISOString() }), now), undefined, "全做完歇了收起");
same(laneOf(row({}), now), undefined, "没计划的收起");
const { listed, folded } = listRows([row({ label: "a", step: "1/4" }), row({ label: "b", step: "2/3", blocked: "要调度派" }), row({ label: "c" }), row({ label: "d", attention: 1 })], now);
same(listed.map((x) => x.row.label), ["b", "d", "a"], "卡住 > 等你确认 > 在干");
same(folded.length, 1, "收起一个");
same(tally(listed, folded.length, 4), { work: 1, paths: 1, wait: 4, stuck: 1, idle: 0, folded: 1, short: 19 }, "顶栏计数, 等你确认按轨上件数");
const on = cellsOf([{ a: now - 12 * M, b: now - 2 * M }], now);
same([on.length, on.filter(Boolean).length, on[on.length - 1]], [37, 3, true], "近 3 小时 37 格, 10 分钟点亮 3 格含现在");
same([ago(4 * M), ago(75 * M), ago(120 * M)], ["4m", "1h15m", "2h"], "时长短写");
console.log("bot-list ok");
