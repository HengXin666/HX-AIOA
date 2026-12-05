// 铃铛两道 (#270) 自测: node --import tsx src/core/bell-model.check.ts (不进应用包)
import { bellModel } from "./bell-model";
import { MOCK_BELL } from "./bell-mock";

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const m = bellModel(MOCK_BELL);
ok(same(m.collab.map((c) => `${c.kind}:${c.id}`).sort(), ["chat:发布群", "event:e5", "task:t1"]), "协作: 任务, 成员发的 need_me, @我 的会话");
ok(m.data[0]?.group === "Uptime Kuma", "critical 所在的来源置顶");
ok(!m.data.some((g) => g.group === "nas-01"), "指标不再进事件分组, 由数据道的来源行显示");
ok(m.data.find((g) => g.group === "Uptime Kuma")?.items[0]?.subject === "nas-01", "事件带上 subject, 好挂到来源行");
ok(m.count === 4, "角标: 协作 3 + 未确认 critical 1");
console.log("bell-model 5 项通过");
