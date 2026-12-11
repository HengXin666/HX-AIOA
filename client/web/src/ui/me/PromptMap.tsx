import type { PromptItem } from "@hx-aioa/protocol";
import { link } from "../../app/router";
import { CHIP_H, HEAD_H, LABEL_W, MAP_EDGES, MAP_H, MAP_LANES, MAP_NODES, MAP_W, NODE_W, nodeH, type MapNode, type MapRef } from "./prompt-map";

// 提示词地图 (#313): 泳道 x 时刻的流程图, 按 prompt-map.ts 的表画; 提示词是链接, 点了进 #/me/prompts/<id>, 浏览器后退回到地图
export const FULL_SEG = "_full";
const R = 8;

type Box = { x: number; y: number; w: number; h: number };
const boxOf = (n: MapNode): Box => ({ x: n.x, y: n.y, w: NODE_W, h: nodeH(n) });

// 连线: 目标整个在下方 (或上方) 时走上下边, 否则走左右边; 都画成三次曲线
function route(a: Box, b: Box): { d: string; mx: number; my: number } {
  let p: [number, number];
  let q: [number, number];
  let vertical = true;
  if (b.y >= a.y + a.h) [p, q] = [[a.x + a.w / 2, a.y + a.h], [b.x + b.w / 2, b.y]];
  else if (b.y + b.h <= a.y) [p, q] = [[a.x + a.w / 2, a.y], [b.x + b.w / 2, b.y + b.h]];
  else {
    vertical = false;
    [p, q] = b.x >= a.x + a.w ? [[a.x + a.w, a.y + a.h / 2], [b.x, b.y + b.h / 2]] : [[a.x, a.y + a.h / 2], [b.x + b.w, b.y + b.h / 2]];
  }
  const [mx, my] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const c = vertical ? `${p[0]} ${my}, ${q[0]} ${my}` : `${mx} ${p[1]}, ${mx} ${q[1]}`;
  return { d: `M ${p[0]} ${p[1]} C ${c}, ${q[0]} ${q[1]}`, mx, my };
}

function refLabel(ref: MapRef, items: PromptItem[]): { href: string; text: string; tip: string; changed: boolean } {
  if ("full" in ref) return { href: link("me", "prompts", FULL_SEG), text: "拼好的全文", tip: "云 Agent 真正收到的专属指令与接入语", changed: false };
  const item = items.find((i) => i.def.id === ref.id);
  const sec = ref.sec ? item?.def.sections?.find((s) => s.key === ref.sec) : undefined;
  const title = item?.def.title ?? ref.id;
  return { href: link("me", "prompts", ref.id), text: sec?.title ?? title, tip: sec ? `${title} · ${sec.title}` : title, changed: !!item?.override };
}

function Node({ n, items }: { n: MapNode; items: PromptItem[] }) {
  const h = nodeH(n);
  return (
    <g>
      <rect x={n.x} y={n.y} width={NODE_W} height={h} rx={R} className={n.none ? "fill-muted stroke-border" : "fill-card stroke-border"} strokeDasharray={n.none ? "4 3" : undefined} />
      <text x={n.x + 10} y={n.y + 18} className="fill-foreground text-xs font-medium">
        {n.title}
      </text>
      <text x={n.x + 10} y={n.y + 34} className="fill-muted-foreground text-xs">
        {n.via}
      </text>
      {(n.refs ?? []).map((ref, i) => {
        const r = refLabel(ref, items);
        const y = n.y + HEAD_H + i * CHIP_H;
        return (
          <a key={r.href + r.text} href={r.href} className="group">
            <title>{r.tip}</title>
            <rect x={n.x + 6} y={y} width={NODE_W - 12} height={CHIP_H - 4} rx={4} className="fill-primary/10 stroke-primary/30 group-hover:fill-primary/20 group-focus-visible:stroke-ring" />
            <text x={n.x + 14} y={y + 14} className="fill-primary text-xs">
              {r.text}
            </text>
            {r.changed && <circle cx={n.x + NODE_W - 16} cy={y + 10} r={3} className="fill-warning" />}
          </a>
        );
      })}
      {(n.none ?? []).map((line, i) => (
        <text key={line} x={n.x + 10} y={n.y + HEAD_H + 14 + i * CHIP_H} className="fill-muted-foreground text-xs">
          {line}
        </text>
      ))}
    </g>
  );
}

export function PromptMap({ items }: { items: PromptItem[] }) {
  const byId = new Map(MAP_NODES.map((n) => [n.id, n]));
  return (
    <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} role="img" aria-label="提示词地图: 谁在哪个时刻收到哪份提示词" className="h-auto w-full">
      <defs>
        <marker id="pm-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 8 4 L 0 8 z" className="fill-muted-foreground" />
        </marker>
      </defs>
      {MAP_LANES.map((l, i) => (
        <g key={l.id}>
          <rect x={0} y={l.y} width={MAP_W} height={l.h} className={i % 2 ? "fill-transparent" : "fill-muted/40"} />
          <text x={12} y={l.y + 24} className="fill-foreground text-sm font-medium">
            {l.title}
          </text>
          <text x={12} y={l.y + 42} className="fill-muted-foreground text-xs">
            {l.note}
          </text>
          <line x1={LABEL_W} x2={LABEL_W} y1={l.y + 8} y2={l.y + l.h - 8} className="stroke-border" />
        </g>
      ))}
      {MAP_EDGES.map((e) => {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) return null;
        const r = route(boxOf(a), boxOf(b));
        return (
          <g key={`${e.from}-${e.to}`}>
            <path d={r.d} fill="none" className="stroke-muted-foreground" strokeWidth={1.2} markerEnd="url(#pm-arrow)" />
            {e.label && (
              <text x={r.mx} y={r.my - 4} textAnchor="middle" className="fill-muted-foreground stroke-background text-xs" strokeWidth={4} paintOrder="stroke">
                {e.label}
              </text>
            )}
          </g>
        );
      })}
      {MAP_NODES.map((n) => (
        <Node key={n.id} n={n} items={items} />
      ))}
    </svg>
  );
}
