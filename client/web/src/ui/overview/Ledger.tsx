import {
  BINDING_STAGES,
  BINDINGS_Q,
  LEDGER_FAKE,
  LEDGER_STEPS,
  LEDGER_TITLE,
  PATH_BINDINGS,
  POINT_LEDGER_VIEW,
  extLinkOf,
  ledgerCells,
  type BindingEvidence,
  type BindingLedger,
  type BindingStage,
  type Envelope,
  type LedgerItem,
  type LedgerRow,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { link } from "../../app/router";
import { NavLink } from "../../app/nav-link";
import { api } from "../../core/auth";
import { chats, titleOf } from "../../core/chats";
import { link as hub } from "../../core/link";
import { ago } from "../chat/agent-status";
import { KitChips, KitError, KitExtLink, KitLoading, KitRow, KitRowGroup, KitStats, type KitBadge } from "../kit";
import { PageHeader } from "../kit/Panes";

// 落实总账整页 (#2259): #/overview/ledger[/<阶段|fake>], 跨群每句原话一行 (原话, issue / PR, 干活的, 六格, 最新证据)
// 打开读一次; 进度卡与议题卡的 ev 帧来了攒 2 秒重读第一页, 不轮询
const CELL = ["bg-sem-border", "bg-sem-success", "bg-sem-warning"] as const;
const REFRESH_MS = 2_000;
const STAGE_LABEL = Object.fromEntries(BINDING_STAGES.map((s, i) => [s, LEDGER_STEPS[i]])) as Record<BindingStage, string>;
const EVIDENCE_LABEL: Record<BindingEvidence["kind"], string> = { pr: "PR", ci: "CI", deploy: "部署", verify: "验收", msg: "消息" };
type Filter = BindingStage | typeof LEDGER_FAKE;

function Cells({ stage }: { stage: BindingStage }) {
  const cells = ledgerCells(stage);
  return (
    <span className="flex items-center gap-1" aria-label={`落实到 ${STAGE_LABEL[stage]}`} data-ledger-stage={cells.join("")}>
      {cells.map((c, i) => (
        <span key={LEDGER_STEPS[i]} title={LEDGER_STEPS[i]} className={`h-1.5 w-8 rounded-sm ${CELL[c]}`} />
      ))}
      <span className="ml-1 text-xs text-sem-text-muted">{STAGE_LABEL[stage]}</span>
    </span>
  );
}

function Item({ it, kind }: { it: LedgerItem; kind: "issue" | "PR" }) {
  const v = it.url ? extLinkOf(it.url) : null;
  return v ? <KitExtLink value={v} {...(it.state ? { state: it.state } : {})} /> : <span className="text-xs">{`${kind} #${it.n}`}</span>;
}

function Evidence({ list }: { list: BindingEvidence[] }) {
  const e = list.reduce<BindingEvidence | undefined>((a, b) => (!a || b.at >= a.at ? b : a), undefined);
  if (!e) return null;
  const v = extLinkOf(e.ref);
  return (
    <span className="flex items-center gap-1 text-xs text-sem-text-muted">
      {`${EVIDENCE_LABEL[e.kind]} · ${ago(e.at)}`}
      {v ? <KitExtLink value={v} /> : <span className="text-sem-text">{e.ref}</span>}
    </span>
  );
}

function Row({ r }: { r: LedgerRow }) {
  const meta = chats.meta(r.room);
  const room = meta ? titleOf(meta) : (r.roomTitle ?? r.room);
  const who = r.said ? `${r.said.name} · ${ago(r.said.ts)}` : "原话已撤回";
  const badges: KitBadge[] = r.fakeDone ? [{ text: "假完成", tone: "danger" }] : [];
  const items = [...r.issueItems.map((it) => <Item key={`i${it.n}`} it={it} kind="issue" />), ...r.prItems.map((it) => <Item key={`p${it.n}`} it={it} kind="PR" />)];
  return (
    <KitRow
      lines={2}
      title={r.said?.text ?? `${room} 第 ${r.seq} 条`}
      sub={[who, room, r.topicTitle ? `议题 ${r.topicTitle}` : "", r.agents.length ? `干活: ${r.agents.join(", ")}` : ""].filter(Boolean).join(" · ")}
      badges={badges}
      value={ago(r.updatedAt)}
      href={link("chat", r.room, String(r.seq))}
      attrs={{ "data-ledger-row": `${r.room}:${r.seq}`, "data-ledger-fake": String(r.fakeDone) }}
      below={
        <span className="flex flex-col gap-1">
          <Cells stage={r.stage} />
          <span className="relative z-10 flex flex-wrap items-center gap-x-3 gap-y-1">{items.length ? items : <span className="text-xs text-sem-text-muted">还没有 issue / PR</span>}</span>
          <span className="relative z-10">
            <Evidence list={r.evidence} />
          </span>
        </span>
      }
    />
  );
}

/** 顶上四个数与筛选, 下面每句原话一行; more 给了才有 "更早的"。 */
export function LedgerBoard({ l, filter, onFilter, more }: { l: BindingLedger; filter: Filter | null; onFilter: (f: Filter | null) => void; more?: () => void }) {
  const s = l.summary;
  const options = [...BINDING_STAGES.map((v) => ({ value: v as Filter, label: STAGE_LABEL[v], count: s.byStage[v] })), { value: LEDGER_FAKE as Filter, label: "假完成", count: s.fake }];
  return (
    <div className="flex flex-col gap-4" data-point={POINT_LEDGER_VIEW}>
      <KitStats
        items={[
          { label: "几句原话", value: s.total },
          { label: "在途", value: s.going, tone: "primary" },
          { label: "假完成", value: s.fake, tone: "danger", hint: "issue 全关了却没部署, 或还有 PR 开着" },
          { label: "已落实", value: s.done, tone: "success" },
        ]}
      />
      {!l.known && <span className="text-xs text-sem-text-muted">没接 GitHub, 看不到 issue / PR 开没开, 不判假完成</span>}
      <KitChips label="筛选" wrap all="全部" allCount={s.total} value={filter} options={options} onChange={onFilter} />
      <KitRowGroup empty={filter ? "这个筛选下没有原话" : "还没有派出去的原话。在群里 @ Agent 派活后这里自动出现"}>
        {l.rows.map((r) => (
          <Row key={`${r.room}:${r.seq}`} r={r} />
        ))}
      </KitRowGroup>
      {more && (
        <Button variant="outline" size="sm" className="self-center" onClick={more}>
          更早的
        </Button>
      )}
    </div>
  );
}

const isFilter = (v: string | undefined): v is Filter => !!v && (v === LEDGER_FAKE || (BINDING_STAGES as readonly string[]).includes(v));
const urlOf = (f: Filter | null, before?: string) => {
  const q = new URLSearchParams();
  if (f) q.set(BINDINGS_Q.stage, f);
  if (before) q.set(BINDINGS_Q.before, before);
  const s = q.toString();
  return s ? `${PATH_BINDINGS}?${s}` : PATH_BINDINGS;
};
// 原话绑定会跟着变的帧: 进度卡 (派活, 开工, PR, 合入) 与议题卡
const touches = (ev: Envelope) => ev.kind === "event" && (!!ev.data.progress || !!ev.data.topic);

/** 整页: 读第一页, 翻更早的接在后面; 筛选在地址里。 */
export function LedgerPage({ path }: { path: string[] }) {
  const filter = isFilter(path[1]) ? path[1] : null;
  const [l, setL] = useState<BindingLedger>();
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    api<BindingLedger>(urlOf(filter))
      .then((x) => (setL(x), setErr("")))
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  }, [filter]);
  useEffect(load, [load]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const off = hub.frames.on((f) => {
      if (f.t !== "ev" || !touches(f.ev as Envelope) || timer.current) return;
      timer.current = setTimeout(() => ((timer.current = undefined), load()), REFRESH_MS);
    });
    return () => (off(), clearTimeout(timer.current), (timer.current = undefined));
  }, [load]);
  const more = l?.next ? () => void api<BindingLedger>(urlOf(filter, l.next)).then((x) => setL((p) => p && { ...x, rows: [...p.rows, ...x.rows] })) : undefined;
  const pick = (f: Filter | null) => (location.hash = f ? link("overview", "ledger", f) : link("overview", "ledger"));
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <PageHeader
        title={LEDGER_TITLE}
        back={link("overview")}
        actions={
          <Button size="sm" variant="ghost" asChild>
            <NavLink href={link("overview", "progress")}>全局进展</NavLink>
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6 [&>*]:shrink-0">
        {err ? <KitError reason={err} onRetry={load} /> : l ? <LedgerBoard l={l} filter={filter} onFilter={pick} {...(more ? { more } : {})} /> : <KitLoading rows={6} />}
      </div>
    </div>
  );
}
