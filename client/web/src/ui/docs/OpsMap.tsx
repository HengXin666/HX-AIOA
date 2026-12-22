import { OP_FAIL, OP_GROUPS, OP_HOOK, OP_MAP_LABELS, OP_STAGES, OP_STATES, OP_STRATEGIES, OP_SURFACES, OPS } from "@hx-aioa/protocol";

// Agent 能力架构图 (#1042, 切点 ui.docs.agent.map; 对照 docs/design/agent-ops.svg): 登记表 → 各个面, 七段模板管线 (每段是切点), 策略, 回执状态;
// 文字全部取协议 ops.ts, 这里只排位置; 颜色只用令牌类, 跟亮暗主题走 (同 me/PromptMap.tsx)
const W = 1100;
const H = 344;
const R = 8;
const GAP = 12;
const REG_W = 220;
const ROW1 = 6;
const ROW2 = 140;
const ROW3 = 246;
const BOX_H = 52;
const CHIP_H = 40;
const HALF = 530;

const BOX = "fill-card stroke-border";
const SOFT = "fill-primary/10 stroke-primary/30";
const TITLE = "fill-foreground text-xs font-medium";
const NOTE = "fill-muted-foreground text-xs";
const HEAD = "fill-foreground text-sm font-medium";

const spread = (x0: number, x1: number, n: number) => {
  const w = (x1 - x0 - GAP * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => ({ x: x0 + i * (w + GAP), w }));
};

function Arrow({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) {
  return <line x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-muted-foreground" strokeWidth={1.2} markerEnd="url(#om-arrow)" />;
}

function Registry() {
  return (
    <g>
      <rect x={0} y={ROW1} width={REG_W} height={88} rx={R} className={SOFT} />
      <text x={14} y={ROW1 + 26} className="fill-primary text-sm font-medium">
        {OP_MAP_LABELS.registry}
      </text>
      <text x={14} y={ROW1 + 50} className={NOTE}>
        {`${OPS.length} 个 op · ${OP_GROUPS.length} 组`}
      </text>
      <text x={14} y={ROW1 + 72} className={NOTE}>
        {OP_MAP_LABELS.idRule}
      </text>
    </g>
  );
}

function Surfaces() {
  const x0 = REG_W + 40;
  const cells = spread(x0, W, OP_SURFACES.length);
  const y = ROW1 + 28;
  return (
    <g>
      <text x={x0} y={ROW1 + 12} className={NOTE}>
        {OP_MAP_LABELS.surfaces}
      </text>
      <Arrow x1={REG_W} y1={y + CHIP_H / 2} x2={x0 - 4} y2={y + CHIP_H / 2} />
      {OP_SURFACES.map((s, i) => (
        <g key={s}>
          <rect x={cells[i]!.x} y={y} width={cells[i]!.w} height={CHIP_H} rx={R} className={BOX} />
          <text x={cells[i]!.x + cells[i]!.w / 2} y={y + 25} textAnchor="middle" className={TITLE}>
            {s}
          </text>
        </g>
      ))}
    </g>
  );
}

function Pipeline() {
  const cells = spread(0, W, OP_STAGES.length);
  return (
    <g>
      <text x={0} y={ROW2 - 14} className={HEAD}>
        {OP_MAP_LABELS.pipeline}
      </text>
      <text x={W} y={ROW2 - 14} textAnchor="end" className={NOTE}>
        {OP_HOOK}
      </text>
      {OP_STAGES.map((s, i) => {
        const c = cells[i]!;
        return (
          <g key={s.id}>
            <rect x={c.x} y={ROW2} width={c.w} height={BOX_H} rx={R} className={BOX} />
            <text x={c.x + 12} y={ROW2 + 21} className={TITLE}>
              {`${i + 1} ${s.id}`}
            </text>
            <text x={c.x + 12} y={ROW2 + 39} className={NOTE}>
              {s.note}
            </text>
            {i > 0 && <Arrow x1={cells[i - 1]!.x + cells[i - 1]!.w} y1={ROW2 + BOX_H / 2} x2={c.x - 2} y2={ROW2 + BOX_H / 2} />}
          </g>
        );
      })}
    </g>
  );
}

function Strategies() {
  return (
    <g>
      <text x={0} y={ROW3 - 14} className={HEAD}>
        {OP_MAP_LABELS.strategies}
      </text>
      <rect x={0} y={ROW3} width={HALF} height={92} rx={R} className={BOX} />
      {OP_STRATEGIES.map((s, i) => (
        <text key={s} x={14} y={ROW3 + 26 + i * 24} className={i === OP_STRATEGIES.length - 1 ? NOTE : TITLE}>
          {s}
        </text>
      ))}
    </g>
  );
}

function States() {
  const x0 = W - HALF;
  const cells = spread(x0, W, OP_STATES.length);
  return (
    <g>
      <text x={x0} y={ROW3 - 14} className={HEAD}>
        {OP_MAP_LABELS.states}
      </text>
      {OP_STATES.map((s, i) => {
        const c = cells[i]!;
        return (
          <g key={s}>
            <rect x={c.x} y={ROW3} width={c.w} height={CHIP_H} rx={R} className={i === OP_STATES.length - 1 ? SOFT : BOX} />
            <text x={c.x + c.w / 2} y={ROW3 + 25} textAnchor="middle" className={TITLE}>
              {s}
            </text>
            {i > 0 && <Arrow x1={cells[i - 1]!.x + cells[i - 1]!.w} y1={ROW3 + CHIP_H / 2} x2={c.x - 2} y2={ROW3 + CHIP_H / 2} />}
          </g>
        );
      })}
      <text x={x0} y={ROW3 + 72} className="fill-destructive text-xs">
        {OP_FAIL}
      </text>
    </g>
  );
}

export function OpsMap() {
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={OP_MAP_LABELS.title} className="h-auto w-full" data-slot="ops-map">
      <defs>
        <marker id="om-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 8 4 L 0 8 z" className="fill-muted-foreground" />
        </marker>
      </defs>
      <Registry />
      <Surfaces />
      <Pipeline />
      <Strategies />
      <States />
    </svg>
  );
}
