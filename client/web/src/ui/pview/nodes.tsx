import type { ViewCell, ViewNode } from "@hx-aioa/protocol";
import { Alert, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Badge } from "@hx/ui/ui/badge";
import { Progress } from "@hx/ui/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { ExternalLink } from "lucide-react";
import { EXTERNAL } from "../../core/constants";
import { TONE_ALERT, TONE_BAR, TONE_DOT, TONE_TEXT } from "../../core/pview-fmt";
import { Quiet } from "../overview/parts";
import { ActionButton, TimeText } from "./ctx";
import { ViewForm } from "./ViewForm";
import { ViewList } from "./ViewList";
import { ViewTree } from "./ViewTree";

const MUTED = "text-xs text-muted-foreground";
const PERCENT = 100;
const TEXT_SIZE = { s: "text-xs", m: "text-sm", l: "text-base font-semibold" } as const;

function CellValue({ c }: { c: ViewCell }) {
  return <span className={TONE_TEXT[c.tone ?? "default"]}>{c.time ? <TimeText t={c.time} /> : (c.value ?? "-")}</span>;
}

function Stats({ items }: { items: ViewCell[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2">
      {items.map((c, i) => (
        <div key={`${c.label}-${i}`} className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border p-2.5" title={c.hint}>
          <span className={`truncate ${MUTED}`}>{c.label}</span>
          <span className="truncate font-mono text-lg font-semibold tabular-nums">
            <CellValue c={c} />
          </span>
        </div>
      ))}
    </div>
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
      return (
        <section className="flex flex-col gap-2.5 rounded-lg border border-border p-3">
          {n.title && <h4 className="text-sm font-medium">{n.title}</h4>}
          <Nodes nodes={n.nodes} />
        </section>
      );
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
    <div className="flex min-w-0 flex-col gap-3">
      {nodes.map((n, i) => (
        <Node key={`${n.t}-${i}`} n={n} />
      ))}
    </div>
  );
}
