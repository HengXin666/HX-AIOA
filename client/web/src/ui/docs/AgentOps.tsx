import { OP_MAP_LABELS, OP_PAGE_PURPOSE, OP_PAGE_TITLE, OP_WAITS, opAgentReady, type OpDef, type OpWait } from "@hx-aioa/protocol";
import { CodeBlock } from "@hx/ui/agent";
import { Input } from "@hx/ui/ui/input";
import { Network, Search } from "lucide-react";
import { useState } from "react";
import { link } from "../../app/router";
import { AgentIcon, KitBlock, KitChips, KitFacts, KitPage, KitQuiet, KitRow, KitRowGroup, type KitBadge } from "../kit";
import { OpsMap } from "./OpsMap";
import { filtered, groupLines, LABEL, NO_FILTER, opDetail, opFacts, pickGroup, type OpAvail, type OpFilter } from "./ops-model";

// Agent 能力文档页 #/docs/agent/<分组> (#1042 P1, 设计 docs/design/agent-ops.md 第 7 节): 给主人与群成员看, Agent 自己读 help 与 skill。
// 内容全部来自协议登记表 (protocol/src/v1/ops.ts); 切点 (#578 P4 落地时按 id 包 withPoint): ui.docs.agent (整页), ui.docs.agent.map (架构图),
// ui.docs.agent.filter (筛选, core 是 ops-model.ts 的 matchOp), ui.docs.agent.op (每个 op 一行与展开的详情)
export const DOCS_AGENT = "agent";
const SEARCH = "搜命令, 说明或接口";
const GROUPS = "分组";
const WAIT_LABEL = "等结果的方式";
const AVAIL_LABEL = "Agent 能不能用";
const WAIT_CHOICES = OP_WAITS.map((w) => ({ value: w.id, label: w.title }));
const AVAIL_CHOICES: { value: OpAvail; label: string }[] = [
  { value: "ready", label: LABEL.ready },
  { value: "gap", label: LABEL.gap },
];

function badgesOf(op: OpDef): KitBadge[] {
  const out: KitBadge[] = [];
  if (op.sensitive) out.push({ text: LABEL.sensitive, tone: "warning" });
  if (!opAgentReady(op)) out.push({ text: LABEL.gap, tone: "muted" });
  return out;
}

export function OpOpen({ op }: { op: OpDef }) {
  const cli = [op.surfaces.cli, op.surfaces.alias].filter(Boolean).join("\n");
  const where = [
    { label: LABEL.id, value: op.id },
    ...(op.surfaces.http ? [{ label: LABEL.http, value: op.surfaces.http }] : []),
    ...(op.surfaces.web ? [{ label: LABEL.web, value: LABEL.yes }] : []),
  ];
  return (
    <div className="flex min-w-0 flex-col gap-2 pb-3 pl-2" data-slot="op-detail">
      {cli && <CodeBlock code={cli} language="bash" theme="auto" lineNumbers={false} />}
      <KitFacts items={where} />
      <KitFacts items={opDetail(op)} />
    </div>
  );
}

function OpRow({ op }: { op: OpDef }) {
  return <KitRow title={op.title} facts={opFacts(op)} badges={badgesOf(op)} open={<OpOpen op={op} />} attrs={{ "data-op": op.id }} />;
}

export default function AgentOps({ seg }: { seg?: string }) {
  const [f, setF] = useState<OpFilter>(NO_FILTER);
  const lines = groupLines(f);
  const group = pickGroup(seg, lines);
  const line = lines.find((l) => l.id === group)!;
  const ops = filtered(f).filter((o) => o.group === group);
  const all = filtered({ ...NO_FILTER, q: f.q });
  return (
    <KitPage title={OP_PAGE_TITLE} sub={OP_PAGE_PURPOSE} icon={<AgentIcon />}>
      <KitBlock title={OP_MAP_LABELS.title} icon={<Network />}>
        <OpsMap />
      </KitBlock>
      <div className="flex flex-wrap items-center gap-3" data-slot="ops-filter">
        <div className="relative w-72">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder={SEARCH} aria-label={SEARCH} className="pl-8" />
        </div>
        <KitChips<OpWait> label={WAIT_LABEL} options={WAIT_CHOICES.map((c) => ({ ...c, count: all.filter((o) => o.cost.wait === c.value).length }))} all value={f.wait} onChange={(wait) => setF({ ...f, wait })} />
        <KitChips<OpAvail> label={AVAIL_LABEL} options={AVAIL_CHOICES.map((c) => ({ ...c, count: all.filter((o) => (c.value === "ready") === opAgentReady(o)).length }))} all value={f.avail} onChange={(avail) => setF({ ...f, avail })} />
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[18rem_minmax(0,1fr)]">
        <KitBlock title={GROUPS} count={lines.length}>
          <KitRowGroup>
            {lines.map((l) => (
              <KitRow key={l.id} title={l.title} sub={l.purpose} lines={2} value={String(l.n)} active={l.id === group} dim={!l.n} href={link("docs", DOCS_AGENT, l.id)} attrs={{ "data-group": l.id }} />
            ))}
          </KitRowGroup>
        </KitBlock>
        <KitBlock title={line.title} count={ops.length} hint={line.purpose}>
          <KitRowGroup empty={<KitQuiet>{LABEL.none}</KitQuiet>}>
            {ops.map((op) => (
              <OpRow key={op.id} op={op} />
            ))}
          </KitRowGroup>
        </KitBlock>
      </div>
    </KitPage>
  );
}
