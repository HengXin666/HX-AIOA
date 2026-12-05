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
ok(
  same(
    m.data
      .find((g) => g.group === "nas-01")
      ?.items.map((d) => d.value)
      .sort(),
    ["12%", "63%", "82%"],
  ),
  "指标每个字段一条最新值",
);
ok(m.count === 4, "角标: 协作 3 + 未确认 critical 1");
console.log("bell-model 4 项通过");
