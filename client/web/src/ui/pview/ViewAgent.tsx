import { VIEW_CARD_STATE, confirmParts, type ViewAction, type ViewAttnRow, type ViewCard, type ViewLine, type ViewNode, type ViewRailItem, type ViewTime } from "@hx-aioa/protocol";
import { useContext, useState, useSyncExternalStore } from "react";
import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { KitAgentCard, KitAgentCards, KitAttention, KitChipList, KitConfirm, KitDigest, KitGroup, KitRail, type KitLine } from "../kit";
import { ActCtx, ActionButton, TimeText, useAsk } from "./ctx";
import { cellsOf, Nodes } from "./nodes";

// 插件界面 1.3 (#612) 的 Agent 节点 -> Kit 件; 只做映射, 排法在 kit/agent.tsx
type Node<T extends ViewNode["t"]> = Extract<ViewNode, { t: T }>;

const when = (t?: ViewTime & { label?: string }) =>
  t && (
    <>
      {t.label ?? ""}
      <TimeText t={t} />
    </>
  );

/** 一行: 右侧优先时刻, 没有时刻才是 note; 有时刻时 note 接在正文后。 */
export const lineOf = (l?: ViewLine): KitLine | undefined =>
  l && { label: l.label, text: l.text, tone: l.tone, note: l.time ? l.note : undefined, end: l.time ? when(l.time) : l.note };

function Card({ c }: { c: ViewCard }) {
  const flash = useFlash() === c.id;
  return (
    // data-view-card: 需要你看的行按它找到这张卡滚过去 (#637)
    <div data-view-card={c.id} className={`rounded-xl transition-shadow ${flash ? FLASH : ""}`}>
    <KitAgentCard
      title={c.title}
      prefix={c.prefix}
      state={VIEW_CARD_STATE[c.state]}
      fresh={c.fresh}
      series={c.series ?? 0}
      plan={c.plan}
      ckpt={lineOf(c.ckpt)}
      now={lineOf(c.now)}
      err={lineOf(c.err)}
      facts={c.facts && cellsOf(c.facts)}
      actions={c.actions?.map((a, i) => <ActionButton key={`${a.call}-${i}`} a={a} size="xs" quiet />)}
      fold={c.fold}
    >
      {c.detail && <Nodes nodes={c.detail} />}
    </KitAgentCard>
    </div>
  );
}

export function ViewCards({ n }: { n: Node<"cards"> }) {
  if (!n.items.length) return n.empty ? <p className="text-xs text-sem-text-muted">{n.empty}</p> : null;
  return (
    <KitAgentCards>
      {n.items.map((c) => (
        <Card key={c.id} c={c} />
      ))}
    </KitAgentCards>
  );
}

export function ViewGroup({ n }: { n: Node<"group"> }) {
  return (
    <KitGroup title={n.title} icon={n.icon && <DynamicIcon name={n.icon as IconName} />} badge={n.badge} count={n.count}>
      <Nodes nodes={n.nodes} />
    </KitGroup>
  );
}

const railOf = (x: ViewRailItem) => ({ id: x.id, when: <TimeText t={x.time} />, text: x.text, label: x.label, tone: x.tone, note: x.note, fresh: x.fresh });

export const ViewRail = ({ n }: { n: Node<"rail"> }) => <KitRail items={n.items.map(railOf)} peek={n.peek} empty={n.empty} />;

// chips 项带 action (#2351) 时可点 (如条目标签筛选), 写了 confirm 先确认
export function ViewChips({ n }: { n: Node<"chips"> }) {
  const ask = useAsk();
  const items = n.items.map((c) => (typeof c === "string" ? c : { text: c.text, count: c.count, on: c.on, onClick: c.action ? () => ask.go(c.action!) : undefined }));
  return (
    <>
      <KitChipList items={items} title={n.title} path={n.path} peek={n.peek} />
      {ask.dialog}
    </>
  );
}

const FLASH_MS = 1600;
const FLASH = "ring-2 ring-sem-primary";

// 正在描圈的卡片 id: 放在组件外, 标为已看后整页重画 (卡片重挂) 也不丢 (#637)
let flashing: string | null = null;
const flashSubs = new Set<() => void>();
const setFlash = (id: string | null) => {
  flashing = id;
  flashSubs.forEach((f) => f());
};
const useFlash = () =>
  useSyncExternalStore(
    (f) => (flashSubs.add(f), () => void flashSubs.delete(f)),
    () => flashing,
    // 服务端渲染 (插件界面单测) 时没有描圈
    () => null,
  );

/** 滚到同页的卡片并短暂描一圈 (#637); 找不到 (已不在页上) 就不滚。 */
function reveal(target: string): void {
  setFlash(target);
  document.querySelector(`[data-view-card="${CSS.escape(target)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  setTimeout(() => flashing === target && setFlash(null), FLASH_MS);
}

/** 需要你看: 点一行执行它的动作, 再滚到它指的卡片 (target); 动作写了 confirm 时先弹 KitConfirm (同 ActionButton, 问句是标题, 其余是后果)。没有 target 的行不画 ›。 */
export function ViewAttention({ n }: { n: Node<"attention"> }) {
  const act = useContext(ActCtx);
  const [ask, setAsk] = useState<ViewAttnRow | null>(null);
  const run = (r: ViewAttnRow) => {
    if (r.target) reveal(r.target);
    if (r.action) void act(r.action);
  };
  const go = (r: ViewAttnRow) => (r.action?.confirm ? setAsk(r) : run(r));
  const row = (r: ViewAttnRow) => ({ id: r.id, who: r.who, what: r.what, text: r.text, tone: r.tone, when: when(r.time), onOpen: r.action || r.target ? () => go(r) : undefined, arrow: !!r.target });
  const asked = ask?.action;
  const parts = asked?.confirm ? confirmParts(asked.confirm, asked.label) : null;
  return (
    <>
      <KitAttention rows={n.rows.map(row)} title={n.title} />
      {ask && asked && parts && (
        <KitConfirm
          open
          onOpenChange={(o) => !o && setAsk(null)}
          title={parts.title}
          description={parts.description}
          action={asked.label}
          danger={asked.tone === "danger"}
          onConfirm={async () => {
            await act(asked);
            if (ask.target) reveal(ask.target);
          }}
        />
      )}
    </>
  );
}

export const ViewDigest = ({ n }: { n: Node<"digest"> }) => (
  <KitDigest title={n.title} items={cellsOf(n.items)} quiet={n.quiet} note={n.note} action={n.action && <ActionButton a={n.action} size="xs" quiet />} />
);
