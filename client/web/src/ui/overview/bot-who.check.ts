import { byPerson, LAZY_SYNC_NAME } from "./bot-who";
import type { BotRow } from "./BotBoard";

// #1667: Agent 看板行换真名并一人一行
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const row = (id: string, label: string, p: Partial<BotRow> = {}): BotRow => ({
  id, label, state: "quiet", sessions: 1, attention: 0, running: false, last: "2026-12-26T01:00:00Z", today: { day: "2026-12-26", ms: 0, segs: [] }, ...p,
});
const who = { t23: { grant: "g1", name: "前端开发-衡昀" } };
const out = byPerson(
  [
    row("t23:", "agent-23", { state: "idle", today: { day: "2026-12-26", ms: 60_000, segs: [["2026-12-26T01:00:00Z", "2026-12-26T01:01:00Z"]] } }),
    row("tn:", "neko-pm", { today: { day: "2026-12-26", ms: 120_000, segs: [["2026-12-26T00:00:00Z", "2026-12-26T00:02:00Z"]] } }),
    row("ext:ctx:g7", "NeKo-PM", { state: "working", last: "2026-12-26T02:00:00Z", step: "1/2" }),
    row("tl:", "hxoa-lazy-sync"),
    row("tx:", "agent-36"),
  ],
  who,
);
same(out.map((r) => r.label), ["前端开发-衡昀", "NeKo-PM", LAZY_SYNC_NAME, "agent-36"], "who 里的令牌换接入名, 没关联的留身份名, 同名并一行");
const neko = out[1]!;
same([neko.state, neko.sessions, neko.today.ms, neko.step, neko.last], ["working", 2, 120_000, "1/2", "2026-12-26T02:00:00Z"], "合并: 状态取最忙, 会话与时长相加, 进度与最后活动取最新");
same(out[0]!.today.segs, [["2026-12-26T01:00:00Z", "2026-12-26T01:01:00Z"]], "时段保留");
same(byPerson([row("t23:", "agent-23")], undefined)[0]!.label, "agent-23", "老令牌没有 who: 照旧显示身份名");
console.log("bot-who.check: 通过");
