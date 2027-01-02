import { isInAppHref, MAX_VIEW_STARS, type ViewRow } from "@hx-aioa/protocol";
import { Sparkline } from "@hx/ui/data";
import { Switch } from "@hx/ui/ui/switch";
import { useContext, useEffect, useState } from "react";
import { rowOpenable, sparkShape } from "../../core/pview-fmt";
import { KIT_TEXT, KitActions, KitRow, KitRowGroup, KitStars, KitThumb, TONE } from "../kit";
import { ActCtx, ActionButton, TimeText } from "./ctx";
import { cellsOf, Nodes } from "./nodes";
import { leadOf } from "./ViewV113";

export const MUTED = "text-xs text-muted-foreground";
const SPARK_OPEN_H = 64;

function Toggle({ r }: { r: ViewRow }) {
  const act = useContext(ActCtx);
  const [on, setOn] = useState(r.toggle!.on);
  useEffect(() => setOn(r.toggle!.on), [r.toggle]);
  const flip = async (v: boolean) => {
    setOn(v);
    if (!(await act(r.toggle!.action, { on: v }))) setOn(!v);
  };
  return (
    <label className={`flex items-center gap-1.5 ${MUTED}`}>
      <Switch size="sm" checked={on} onCheckedChange={(v) => void flip(v)} />
      {r.toggle!.action.label}
    </label>
  );
}

/** 点开后: 整宽走势, 变化与更新时刻, 来源, 详情, 报价链接, 开关与操作。 */
function Open({ r }: { r: ViewRow }) {
  const spark = r.spark ?? [];
  const color = spark.length > 1 && spark.at(-1)! < spark[0]! ? TONE.success : TONE.primary;
  return (
    // 点开的内容挂在行下一道弱竖线里, 和下一行分得开, 嵌套的令牌行也不像同级
    <div className="mb-3 ml-2 flex min-w-0 flex-col gap-3 border-l border-border pr-2 pl-4">
      {spark.length > 1 && <Sparkline values={sparkShape(spark)} color={color} height={SPARK_OPEN_H} animate={false} />}
      <div className={`flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums ${MUTED}`}>
        {r.delta && <span className={KIT_TEXT[r.delta.tone ?? "muted"]}>{r.delta.text}</span>}
        {r.time && (
          <span>
            {r.time.label ?? ""}
            <TimeText t={r.time} />
          </span>
        )}
        {r.note && r.subtitle && <span>{r.subtitle}</span>}
      </div>
      {!!r.detail?.length && <Nodes nodes={r.detail} />}
      {!!r.links?.length && (
        <KitRowGroup empty={false}>
          {r.links.map((l, i) => (
            <KitRow key={`${l.url}-${i}`} size="sm" title={l.label} href={l.url} external={!isInAppHref(l.url)} />
          ))}
        </KitRowGroup>
      )}
      {(r.toggle || (!r.pin && !!r.actions?.length)) && (
        <KitActions>
          {r.toggle && <Toggle r={r} />}
          {!r.pin && r.actions?.map((a, i) => (
            <ActionButton key={`${a.call}-${i}`} a={a} size="xs" />
          ))}
        </KitActions>
      )}
    </div>
  );
}

/** 行尾常显的动作 (pin, #612): 中性小按钮, 危险的先确认。 */
const Pinned = ({ r }: { r: ViewRow }) => (
  <KitActions>
    {r.actions?.map((a, i) => (
      <ActionButton key={`${a.call}-${i}`} a={a} size="xs" quiet />
    ))}
  </KitActions>
);

/** 一行 (KitRow): 收起只有名称, 次行 (note, 没有才 subtitle), 行的 facts, 右侧当前值 (没有就空着, 同安卓, 不画 "-") 与标签; 其余点开看; pin 的动作常显在行尾。 */
export function ViewRowItem({ r }: { r: ViewRow }) {
  // 1.13 行首 lead (图标块, 头像, 语气点); cover 在时以封面为准
  const lead = r.cover ? null : leadOf(r.lead);
  return (
    <KitRow
      title={r.title}
      sub={r.note ?? r.subtitle}
      facts={r.facts ? cellsOf(r.facts) : undefined}
      value={r.value}
      tone={r.tone ?? "default"}
      badges={r.badges}
      dim={r.dim}
      media={r.cover ? <KitThumb url={r.cover.url} shape={r.cover.shape} alt={r.title} /> : lead?.media}
      icon={lead?.icon}
      meta={r.meta}
      kbd={r.kbd}
      below={r.stars ? <KitStars value={r.stars.value} max={r.stars.max ?? MAX_VIEW_STARS} /> : undefined}
      actions={r.pin ? <Pinned r={r} /> : undefined}
      open={rowOpenable(r) ? <Open r={r} /> : undefined}
    />
  );
}

/** 列表 (KitRowGroup + KitRow), 与总览 "需要我" 一样贴着卡片内边。 */
export function ViewList({ rows, empty, inset = true }: { rows: ViewRow[]; empty?: string; inset?: boolean }) {
  return (
    <KitRowGroup empty={empty} inset={inset}>
      {rows.map((r) => (
        <ViewRowItem key={r.id} r={r} />
      ))}
    </KitRowGroup>
  );
}
