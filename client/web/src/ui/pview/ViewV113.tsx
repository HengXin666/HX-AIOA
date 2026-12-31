import { VIEW_STEP_STATE, type ViewAction, type ViewNode, type ViewRowLead, type ViewSegmented, type ViewSearch, type ViewV113Node } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Puzzle } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { KitAvatar, KitAvatars, KitBadge, KitChart, KitCode, KitColumns, KitCopyView, KitDot, KitKbd, KitMarkdown, KitMeter, KitMetric, KitSection, KitSegmentView, KitStepList, KitTimeline, KitToolbar } from "../kit";
import { PersonAvatar } from "../people/PersonAvatar";
import { NavIcon } from "../shell/NavIcon";
import { AccentCtx, accentStyle, ActCtx, ActionButton, TimeText, type Act } from "./ctx";
import { Nodes } from "./nodes";

// 插件界面 1.13 (协议 plugin-view-v113.ts, P3) 的渲染: 每个新节点画成同名 Kit 件 (ui-kit.ts 目录), 这里只做映射与把选择交回插件
// 切点 ui.pview.node (#578 P4 包 withPoint): 节点 -> Kit 件的映射是 core: 实现; 动作的只读弹出是 ui.pview.action.pop

/** 外面已经是卡片 (区块, 插槽外框): 指标卡与计量条不再自带卡片; 只有整页顶层 (app.page) 是 false。 */
export const InCardCtx = createContext(true);
const STEP_LABELS = Object.fromEntries(Object.entries(VIEW_STEP_STATE).map(([k, v]) => [k, v.label])) as Record<keyof typeof VIEW_STEP_STATE, string>;
const AVATAR_SIZE = "sm";
// 行首头像与图标块同宽 (32)
const LEAD_AVATAR = "default";

/** 插件给的图标名 (lucide, isUiIcon 白名单), 认不出画拼图。 */
export const PvIcon = ({ icon, className = "size-4" }: { icon: string; className?: string }) => <NavIcon icon={icon} fallback={Puzzle} className={className} />;

/** 头像: 有 uid 按账号取真头像 (人只经 PersonAvatar), 只有名字画中性兜底。 */
const face = (a: { uid?: string; name: string }, size: "sm" | "default" = AVATAR_SIZE) => (a.uid ? <PersonAvatar uid={a.uid} name={a.name} size={size} /> : <KitAvatar face={{ kind: "other" }} name={a.name} size={size} />);

/** 行首 (row.lead): 图标块, 头像或语气点; icon 为 true 时 KitRow 画成图标块。 */
export function leadOf(l?: ViewRowLead): { media: React.ReactNode; icon: boolean } | null {
  if (!l) return null;
  if ("icon" in l) return { media: <PvIcon icon={l.icon} />, icon: true };
  if ("avatar" in l) return { media: face(l.avatar, LEAD_AVATAR), icon: false };
  return { media: <KitDot tone={l.dot} />, icon: false };
}

/** 分段: 选了就用 action 提交 { [id]: value } (同 auto 表单), 先选上, 失败退回。 */
function Segmented({ s }: { s: ViewSegmented }) {
  const act = useContext(ActCtx);
  const [v, setV] = useState(s.value ?? null);
  useEffect(() => setV(s.value ?? null), [s.value]);
  const pick = async (x: string) => {
    const was = v;
    setV(x);
    if (!(await act(s.action, { [s.id]: x }))) setV(was);
  };
  const items = s.items.map((o) => ({ value: o.value, label: o.label, count: o.count, icon: o.icon ? <PvIcon icon={o.icon} className="size-3.5" /> : undefined }));
  return <KitSegmentView label={s.label ?? s.id} items={items} value={v} onChange={(x) => void pick(x)} />;
}

const search = (act: Act, s: ViewSearch) => ({ placeholder: s.placeholder, value: s.value, onSubmit: (q: string) => void act(s.action, { [s.id]: q }) });

/** 工具条: 搜索回车提交 { [id]: 文字 }, 分段同 segmented, 动作靠右。 */
function Toolbar({ n }: { n: Extract<ViewV113Node, { t: "toolbar" }> }) {
  const act = useContext(ActCtx);
  return (
    <KitToolbar
      search={n.search ? search(act, n.search) : undefined}
      segment={n.segmented && <Segmented s={n.segmented} />}
      actions={n.actions?.map((a, i) => <ActionButton key={`${a.call}-${i}`} a={a} />)}
    />
  );
}

/** 段头右侧 (section.actions + menu): 至多 3 个小按钮, 再一个 ⋯ 菜单 (菜单项可带对象形确认)。 */
export function HeadActions({ actions, menu }: { actions?: ViewAction[]; menu?: ViewAction[] }) {
  if (!actions?.length && !menu?.length) return null;
  return (
    <>
      {actions?.map((a, i) => <ActionButton key={`${a.call}-${i}`} a={a} size="xs" />)}
      {!!menu?.length && <ActionButton a={{ call: "menu", label: "更多", menu }} size="xs" more />}
    </>
  );
}

/** 只读弹出 (action.pop): 点按钮弹 Popover, 里面是插件给的只读节点, 不执行 call; 门户里再套插件主色。 */
export function PopAction({ a, size = "sm" }: { a: ViewAction; size?: "xs" | "sm" }) {
  const accent = useContext(AccentCtx);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" size={size} variant="outline">
          {a.icon && <PvIcon icon={a.icon} className="size-3.5" />}
          {a.label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80" style={accentStyle(accent)}>
        <InCardCtx.Provider value={true}>
          <Nodes nodes={a.pop ?? []} />
        </InCardCtx.Provider>
      </PopoverContent>
    </Popover>
  );
}

/** 一个 1.13 新节点; 不认识的节点不画 (协议只加不改)。 */
export function V113Node({ n, top }: { n: ViewNode; top?: boolean }) {
  const card = useContext(InCardCtx);
  const x = n as ViewV113Node;
  switch (x.t) {
    case "metric":
      return <KitMetric label={x.label} value={x.value} unit={x.unit} delta={x.delta} spark={x.spark} hint={x.hint} tone={x.tone} plain={card} />;
    case "meter":
      return <KitMeter value={x.value} max={x.max} label={x.label} tone={x.tone} segments={x.segments} plain={card} />;
    case "status":
      return <KitBadge text={x.text} tone={x.tone} live={x.live} hint={x.hint} />;
    case "badges":
      return <KitBadge items={x.items} />;
    case "segmented":
      return (
        <div className="flex items-center gap-3">
          {x.label && <span className="text-xs text-sem-text-muted">{x.label}</span>}
          <Segmented s={x} />
        </div>
      );
    case "kbd":
      return <KitKbd keys={x.keys} label={x.label} />;
    case "code":
      return <KitCode code={x.code} lang={x.lang} title={x.title} maxLines={x.maxLines} copy={x.copy} />;
    case "copy":
      return <KitCopyView label={x.label} value={x.value} mask={x.mask} />;
    case "timeline":
      return <KitTimeline peek={x.peek} empty={x.empty} items={x.items.map((it) => ({ id: it.id, title: it.title, text: it.text, tone: it.tone, who: it.who, time: <TimeText t={it.time} />, icon: it.icon ? <PvIcon icon={it.icon} /> : undefined }))} />;
    case "steps":
      return <KitStepList items={x.items} labels={STEP_LABELS} />;
    case "avatars":
      return <KitAvatars max={x.max} label={x.label} items={x.items.map((a, i) => ({ key: `${a.uid ?? a.name}-${i}`, name: a.name, face: face(a) }))} />;
    case "chart": {
      const chart = <KitChart kind={x.kind} labels={x.labels} series={x.series} unit={x.unit} height={x.height} />;
      return x.title ? <KitSection title={x.title}>{chart}</KitSection> : chart;
    }
    case "md":
      return <KitMarkdown text={x.text} />;
    case "toolbar":
      return <Toolbar n={x} />;
    case "columns":
      return (
        <KitColumns cols={x.cols}>
          {x.nodes.map((c, i) => (
            <Nodes key={c.key ?? `${c.t}-${i}`} nodes={[c]} top={top} />
          ))}
        </KitColumns>
      );
    default:
      return null;
  }
}
