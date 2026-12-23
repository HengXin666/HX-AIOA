import { agentWorkOf, type AgentProgress, type ViewNode } from "@hx-aioa/protocol";
import { KitAvatar, KitBlock } from "../kit";
import { AgentRailList } from "../chat-view";
import { StaticNodes } from "../pview/PluginView";
import SHOT from "../../../../../protocol/fixtures/progress-card/step-shot.json";

// ?mock=agentworkshot: #879 验收, 左边工作中弹层 (真宽 w-96), 右边同 5 个 Agent 的活动页 (服务端 connBlock 生成, tools/gen-step-shot.ts)
type Shot = { now: number; view: { nodes: ViewNode[] }; progress: { id: string; name: string; progress: AgentProgress }[] };
const TS_MIN = 1e12;

/** 样例里的时刻挪到现在, 几分钟前不变成一年前。 */
function shift<T>(x: T, d: number): T {
  if (typeof x === "number") return (x > TS_MIN ? x + d : x) as T;
  if (typeof x === "string") return (/^\d{4}-\d\d-\d\dT/.test(x) ? new Date(Date.parse(x) + d).toISOString() : x) as T;
  if (Array.isArray(x)) return x.map((y) => shift(y, d)) as T;
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shift(v, d)])) as T;
  return x;
}

export default function AgentWorkShot() {
  const raw = SHOT as unknown as Shot;
  const d = shift(raw, Date.now() - raw.now);
  const items = d.progress.map((b) => ({
    id: b.id,
    name: b.name,
    text: "",
    running: true,
    work: agentWorkOf({ bot: { id: b.id, progress: b.progress }, cards: [] }),
    face: <KitAvatar face={{ kind: "agent", brand: "codex" }} name={b.name} size="sm" />,
  }));
  return (
    <div className="grid w-[1400px] grid-cols-[440px_1fr] items-start gap-6 p-6" data-shot="">
      <KitBlock title="工作中弹层 · 5 个 Agent 工作中">
        <div className="w-96 rounded-lg border border-sem-border p-1">
          <AgentRailList items={items} onPicked={() => {}} />
        </div>
      </KitBlock>
      <KitBlock title="Agent 活动页 · hx-arch">
        <StaticNodes nodes={d.view.nodes} />
      </KitBlock>
    </div>
  );
}
