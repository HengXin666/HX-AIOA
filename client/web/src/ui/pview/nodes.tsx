import type { ViewCell, ViewNode } from "@hx-aioa/protocol";
import { KIT_GAP, KitActions, KitBadge, KitBlock, KitFacts, KitFold, KitLink, KitMedia, KitNotice, KitQuiet, KitSection, KitStats, KitSteps, KitTable, KitTabs, KitText, type KitCell } from "../kit";
import { memo, useContext, useMemo } from "react";
import { ActionButton, OpenCtx, TimeText } from "./ctx";
import { ViewForm } from "./ViewForm";
import { ViewList } from "./ViewList";
import { ViewTree } from "./ViewTree";
import { ViewAttention, ViewCards, ViewChips, ViewDigest, ViewGroup, ViewRail } from "./ViewAgent";
import { ViewPosters } from "./ViewPosters";
import { ViewGrid } from "./ViewGrid";
import { ViewBars } from "./ViewBars";
import { ViewHeat } from "./ViewHeat";
import { ViewKanban } from "./ViewKanban";
import { ViewFlow } from "./ViewFlow";
import { ViewHero, ViewRating, ViewSheet } from "./ViewMedia";
import { HeadActions, InCardCtx, PvIcon, V113Node } from "./ViewV113";
import { MediaLead } from "./MediaLead";

// 插件界面 (#209) 渲染器: 每种节点一一映射到 AIOA Kit 的同名件 (#214, 目录 protocol/src/v1/ui-kit.ts), 这里不再自拼样式

/** 协议的格子转成 Kit 的格子: 时刻按 fmt 每秒走。 */
export const cellsOf = (items: ViewCell[]): KitCell[] => items.map((c) => ({ label: c.label, value: c.time ? <TimeText t={c.time} /> : (c.value ?? "-"), tone: c.tone, hint: c.hint, copy: c.copy && c.value ? c.value : undefined }));

// 自己就是卡片的节点: 段里有它们时段不再套 KitBlock, 免得卡片套卡片
const CARDISH = new Set<ViewNode["t"]>(["cards", "group", "attention", "digest"]);
const blocky = (n: Extract<ViewNode, { t: "section" }>) => !!n.title && !n.nodes.some((x) => CARDISH.has(x.t));

/** 段的内容: 第一个是图且后面还有内容时左图右文 (#2625), 否则竖排。 */
function SectionBody({ nodes }: { nodes: ViewNode[] }) {
  const first = nodes[0];
  // 段首图一律按标准框 (竖图 12rem 海报), 不吃插件给的 height, 各插件详情页的封面才同一尺寸; 按引用记住, 不破坏 Node 的 memo
  const lead = useMemo(() => (first?.t === "image" ? { ...first, height: undefined } : null), [first]);
  if (!lead || nodes.length < 2) return <Nodes nodes={nodes} />;
  return (
    <MediaLead media={<Node n={lead} />}>
      <Nodes nodes={nodes.slice(1)} />
    </MediaLead>
  );
}

/** 自测探针 (#2623): live.check 数每个节点画了几次; 应用里不挂, 是空操作。 */
export const pvProbe: { node?: (n: ViewNode) => void } = {};

/**
 * top: 页面 (app.page) 的顶层; 这一层的段画成区块卡片 (KitBlock, 收起的是带框的 KitFold), 段里再分段才是 KitSection。
 * memo 按引用比 n: 界面经 shareView 并进来, 没变的节点引用不变就不重画 (#2623)。
 */
const Node = memo(function Node({ n, top }: { n: ViewNode; top?: boolean }) {
  pvProbe.node?.(n);
  const open = useContext(OpenCtx);
  switch (n.t) {
    case "section": {
      // 1.13 段头: 图标, 计数, 一个标签, 右上至多 3 个动作与 ⋯ 菜单
      const head = { icon: n.icon && <PvIcon icon={n.icon} />, count: n.count, badge: n.badge && <KitBadge items={[n.badge]} />, action: n.actions || n.menu ? <HeadActions actions={n.actions} menu={n.menu} /> : undefined };
      if (top && !n.fold && blocky(n))
        return (
          <KitBlock title={n.title} hint={n.summary} {...head}>
            <InCardCtx.Provider value={true}>
              <SectionBody nodes={n.nodes} />
            </InCardCtx.Provider>
          </KitBlock>
        );
      return n.fold ? (
        <KitFold title={n.title} summary={n.summary} boxed={top}>
          <InCardCtx.Provider value={true}>
            <SectionBody nodes={n.nodes} />
          </InCardCtx.Provider>
        </KitFold>
      ) : (
        <KitSection title={n.title} summary={n.summary} {...head}>
          <SectionBody nodes={n.nodes} />
        </KitSection>
      );
    }
    case "tabs":
      return (
        <KitTabs
          items={n.items.map((p) => ({
            id: p.id,
            title: p.icon ? (
              <>
                <PvIcon icon={p.icon} className="size-3.5" />
                {p.title}
              </>
            ) : (
              p.title
            ),
            badge: p.count ?? p.badge,
            content: <Nodes nodes={p.nodes} />,
          }))}
        />
      );
    case "text":
      return (
        <KitText size={n.size} tone={n.tone}>
          {n.text}
        </KitText>
      );
    case "stats":
      return <KitStats items={cellsOf(n.items)} />;
    case "kv":
      return <KitFacts items={cellsOf(n.items)} grid={n.layout === "grid"} />;
    case "list":
      return <ViewList rows={n.rows} empty={n.empty} />;
    case "tree":
      return <ViewTree nodes={n.nodes} empty={n.empty} />;
    case "progress":
      return <KitSteps i={n.i} n={n.n} label={n.label} tone={n.tone} live={n.live} />;
    case "table":
      return <KitTable cols={n.cols} rows={n.rows} />;
    case "image":
      return <KitMedia url={n.url} alt={n.alt} height={n.height} onOpen={open ? () => open({ kind: "image", url: n.url, label: n.alt }) : undefined} />;
    case "link":
      return <KitLink label={n.label} url={n.url} onOpen={open ? () => open({ kind: "link", url: n.url, label: n.label }) : undefined} />;
    case "actions":
      // block (#2351): 每个按钮占满一行, 竖排
      return n.block ? (
        <div className="flex min-w-0 flex-col gap-2">
          {n.items.map((a, i) => (
            <ActionButton key={`${a.call}-${i}`} a={a} block />
          ))}
        </div>
      ) : (
        <KitActions>
          {n.items.map((a, i) => (
            <ActionButton key={`${a.call}-${i}`} a={a} />
          ))}
        </KitActions>
      );
    case "form":
      return <ViewForm key={n.id} n={n} />;
    case "banner":
      return (
        <KitNotice tone={n.tone} title={n.title} action={n.action && <ActionButton a={n.action} size="xs" />}>
          {n.text}
        </KitNotice>
      );
    case "empty":
      // 1.13: 有 title 时 title 是一句话, text 退成次行说明; 一个图标与一个动作
      return (
        <KitQuiet tone={n.tone === "success" ? "success" : "muted"} icon={n.icon && <PvIcon icon={n.icon} />} hint={n.title ? n.text : undefined} action={n.action && <ActionButton a={n.action} />}>
          {n.title ?? n.text}
        </KitQuiet>
      );
    case "cards":
      return <ViewCards n={n} />;
    case "group":
      return <ViewGroup n={n} />;
    case "rail":
      return <ViewRail n={n} />;
    case "chips":
      return <ViewChips n={n} />;
    case "attention":
      return <ViewAttention n={n} />;
    case "digest":
      return <ViewDigest n={n} />;
    case "posters":
      return <ViewPosters n={n} />;
    case "grid":
      return <ViewGrid n={n} />;
    case "bars":
      return <ViewBars n={n} />;
    case "heat":
      return <ViewHeat n={n} />;
    case "kanban":
      return <ViewKanban n={n} />;
    case "flow":
      return <ViewFlow n={n} />;
    case "hero":
      return <ViewHero n={n} />;
    case "rating":
      return <ViewRating n={n} />;
    case "sheet":
      return <ViewSheet n={n} />;
    default:
      // 1.13 新节点 (ViewV113.tsx); 再不认识的新节点不画 (协议只加不改)
      return <V113Node n={n} top={top} />;
  }
});

/** 节点的 React key: 插件给的 key, 否则 "类型-同类第几个"; 前面多出或少了一条提示不会让后面的段与页签重挂 (折叠, 选中页签, 滚动都保住)。 */
export function nodeKeys(nodes: readonly ViewNode[]): string[] {
  const seen = new Map<string, number>();
  return nodes.map((n) => {
    if (n.key) return `k:${n.key}`;
    const i = seen.get(n.t) ?? 0;
    seen.set(n.t, i + 1);
    return `${n.t}-${i}`;
  });
}

/** 一串节点, 竖排; top 见 Node; 同一串 (引用不变) 不重画。 */
export const Nodes = memo(function Nodes({ nodes, top }: { nodes: ViewNode[]; top?: boolean }) {
  const keys = nodeKeys(nodes);
  const list = (
    <div className={`flex min-w-0 flex-col ${KIT_GAP.nodes}`}>
      {nodes.map((n, i) => (
        <Node key={keys[i]} n={n} top={top} />
      ))}
    </div>
  );
  // 整页顶层不在卡片里: 指标卡与计量条自带卡片
  return top ? <InCardCtx.Provider value={false}>{list}</InCardCtx.Provider> : list;
});
