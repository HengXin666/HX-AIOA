import type { ViewCell, ViewNode } from "@hx-aioa/protocol";
import { Alert, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Badge } from "@hx/ui/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { Progress } from "@hx/ui/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { ExternalLink } from "lucide-react";
import { EXTERNAL } from "../../core/constants";
import { TONE_ALERT, TONE_BAR, TONE_DOT, TONE_TEXT } from "../../core/pview-fmt";
import { useState } from "react";
import { Feat, Quiet, TONE } from "../overview/parts";
import { ActionButton, TimeText } from "./ctx";
import { ViewForm } from "./ViewForm";
import { Chevron, ViewList } from "./ViewList";
import { ViewTree } from "./ViewTree";

const MUTED = "text-xs text-muted-foreground";
const PERCENT = 100;
const TEXT_SIZE = { s: "text-xs", m: "text-sm", l: "text-base font-semibold" } as const;

function CellValue({ c }: { c: ViewCell }) {
  return <span className={TONE_TEXT[c.tone ?? "default"]}>{c.time ? <TimeText t={c.time} /> : (c.value ?? "-")}</span>;
}

// 数字格用总览同款 Feat (数字在上, 说明在下, 语义色只点在圆点上)
const FEAT_DOT = { default: undefined, muted: TONE.muted, primary: TONE.primary, success: TONE.success, warning: TONE.warning, danger: TONE.danger } as const;

function Stats({ items }: { items: ViewCell[] }) {
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-3">
      {items.map((c, i) => (
        <div key={`${c.label}-${i}`} title={c.hint}>
          <Feat value={<CellValue c={c} />} label={c.label} color={FEAT_DOT[c.tone ?? "default"]} />
        </div>
      ))}
    </div>
  );
}

type SectionNode = Extract<ViewNode, { t: "section" }>;

/** 分区: 小标题 + 内容; fold 的默认收起, 组头是一行 Item (summary 在次行), 点开看全部。 */
function Section({ n }: { n: SectionNode }) {
  const [open, setOpen] = useState(!n.fold);
  if (!n.fold)
    return (
      <section className="flex min-w-0 flex-col gap-2.5">
        {n.title && <h4 className="text-sm font-medium">{n.title}</h4>}
        {n.summary && <p className={MUTED}>{n.summary}</p>}
        <Nodes nodes={n.nodes} />
      </section>
    );
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section className="min-w-0">
        <ItemGroup className="-mx-2">
          <Item>
            <ItemContent>
              <ItemTitle>
                <CollapsibleTrigger asChild>
                  <ItemTrigger>{n.title}</ItemTrigger>
                </CollapsibleTrigger>
              </ItemTitle>
              {n.summary && <ItemDescription className="tabular-nums">{n.summary}</ItemDescription>}
            </ItemContent>
            <ItemMeta>
              <Chevron open={open} />
            </ItemMeta>
          </Item>
        </ItemGroup>
        <CollapsibleContent className="pt-2">
          <Nodes nodes={n.nodes} />
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

function Kv({ items }: { items: ViewCell[] }) {
  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1 tabular-nums ${MUTED}`}>
      {items.map((c, i) => (
        <span key={`${c.label}-${i}`} title={c.hint}>
          {c.label} <CellValue c={c} />
        </span>
      ))}
    </div>
  );
}

function Node({ n }: { n: ViewNode }) {
  switch (n.t) {
    case "section":
      return <Section n={n} />;
    case "text":
      return <p className={`break-words ${TEXT_SIZE[n.size ?? "m"]} ${TONE_TEXT[n.tone ?? "default"]}`}>{n.text}</p>;
    case "stats":
      return <Stats items={n.items} />;
    case "kv":
      return <Kv items={n.items} />;
    case "list":
      return <ViewList rows={n.rows} empty={n.empty} />;
    case "tree":
      return <ViewTree nodes={n.nodes} empty={n.empty} />;
    case "progress":
      return (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-sm tabular-nums">
            <Badge variant="outline" dot={TONE_DOT[n.tone ?? "primary"]} live={n.live}>
              第 {n.i} / {n.n} 项
            </Badge>
            {n.label && <span className="min-w-0 flex-1 truncate text-muted-foreground">{n.label}</span>}
          </div>
          <Progress value={n.n ? (n.i / n.n) * PERCENT : 0} size="sm" tone={TONE_BAR[n.tone ?? "default"]} />
        </div>
      );
    case "table":
      return (
        <Table>
          <TableHeader>
            <TableRow>
              {n.cols.map((c, i) => (
                <TableHead key={i}>{c}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {n.rows.map((r, i) => (
              <TableRow key={i}>
                {r.map((x, j) => (
                  <TableCell key={j}>{x}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      );
    case "image":
      return <img src={n.url} alt={n.alt ?? ""} loading="lazy" referrerPolicy="no-referrer" className="max-h-64 max-w-full rounded-md object-contain" style={n.height ? { height: n.height } : undefined} />;
    case "link":
      return (
        <a href={n.url} {...EXTERNAL} className="inline-flex items-center gap-1 text-sm text-info hover:underline">
          {n.label}
          <ExternalLink className="size-3.5" />
        </a>
      );
    case "actions":
      return (
        <div className="flex flex-wrap items-center gap-2">
          {n.items.map((a, i) => (
            <ActionButton key={`${a.call}-${i}`} a={a} />
          ))}
        </div>
      );
    case "form":
      return <ViewForm key={n.id} n={n} />;
    case "banner":
      return (
        <Alert variant={TONE_ALERT[n.tone]}>
          {n.title && <AlertTitle>{n.title}</AlertTitle>}
          <AlertDescription className="flex flex-wrap items-center gap-2 break-all">
            <span className="min-w-0 flex-1">{n.text}</span>
            {n.action && <ActionButton a={n.action} size="xs" />}
          </AlertDescription>
        </Alert>
      );
    case "empty":
      return <Quiet tone={n.tone === "success" ? "success" : "muted"}>{n.text}</Quiet>;
  }
}

/** 一串节点, 竖排。 */
export function Nodes({ nodes }: { nodes: ViewNode[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {nodes.map((n, i) => (
        <Node key={`${n.t}-${i}`} n={n} />
      ))}
    </div>
  );
}
