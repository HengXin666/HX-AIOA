import { VIEW_RATING_MAX, type ViewNode, type ViewRatingBody } from "@hx-aioa/protocol";
import { Puzzle } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { KitHero, KitRating, KitSheet, type KitRatingProps } from "../kit";
import { NavIcon } from "../shell/NavIcon";
import { AccentCtx, accentStyle, ActionButton, useAsk } from "./ctx";
import { cellsOf, Nodes } from "./nodes";

// 插件界面富节点 (#2351): hero → KitHero, rating → KitRating, sheet → KitSheet; 只做映射, 不自拼样式
type Node<T extends ViewNode["t"]> = Extract<ViewNode, { t: T }>;

/** 评分体转 Kit 参数: 点评分区执行 action (写了 confirm 先确认)。 */
function useRating(r: ViewRatingBody | undefined): { props?: KitRatingProps; dialog: ReactNode } {
  const ask = useAsk();
  if (!r) return { dialog: null };
  const a = r.action;
  return { props: { score: r.score, max: r.max ?? VIEW_RATING_MAX, count: r.count, rank: r.rank, mine: r.mine, label: r.label, onOpen: a ? () => ask.go(a) : undefined }, dialog: ask.dialog };
}

export function ViewHero({ n }: { n: Node<"hero"> }) {
  const r = useRating(n.rating);
  return (
    <>
      <KitHero
        title={n.title}
        cover={n.cover}
        backdrop={n.backdrop}
        sub={n.sub}
        facts={n.facts ? cellsOf(n.facts) : undefined}
        badges={n.badges}
        rating={r.props}
        actions={n.actions?.length ? n.actions.map((a, i) => <ActionButton key={`${a.call}-${i}`} a={a} />) : undefined}
      />
      {r.dialog}
    </>
  );
}

export function ViewRating({ n }: { n: Node<"rating"> }) {
  const r = useRating(n);
  return (
    <>
      {r.props && <KitRating {...r.props} />}
      {r.dialog}
    </>
  );
}

// 弹层在门户里, 插件主色要再套一层 (同 form.sheet)
export function ViewSheet({ n }: { n: Node<"sheet"> }) {
  const accent = useContext(AccentCtx);
  return (
    <KitSheet label={n.label} title={n.title} tone={n.tone} icon={n.icon ? <NavIcon icon={n.icon} fallback={Puzzle} className="size-3.5" /> : undefined} style={accentStyle(accent)}>
      <Nodes nodes={n.nodes} />
    </KitSheet>
  );
}
