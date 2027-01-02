import { BINDING_STAGES, LEDGER_STEPS, extLinkOf, isLedgerRoom, ledgerCells, ledgerFlag, type BindingEvidence, type BindingStage, type LedgerItem, type LedgerRow } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ExternalLink, ImageIcon, MousePointerClick } from "lucide-react";
import { memo, useState, type ReactNode } from "react";
import { link } from "../../app/router";
import { NavLink } from "../../app/nav-link";
import { chats, titleOf } from "../../core/chats";
import { ago } from "../chat/agent-status";
import { KIT_BADGE, KitAvatar, KitExtLink, KitRow, type KitTone } from "../kit";
import { EXTERNAL } from "../kit/data";
import { LedgerDispatch } from "./LedgerDispatch";
import { LedgerArchiveButton, LedgerReview, type LedgerArchiveFn, type LedgerReviewFn } from "./LedgerReview";

// 全局盘面的一行 (#2622): 原话 -> 派给谁与 hxoa 状态 -> 六格 -> issue / PR -> 证据 (截图统一 16:10, 去实操) -> 通过 / 打回 / 归档
const CELL = ["bg-sem-border", "bg-sem-success", "bg-sem-warning"] as const;
const CELL_TEXT = ["text-sem-text-muted", "text-sem-text", "text-sem-warning"] as const;
export const STAGE_LABEL = Object.fromEntries(BINDING_STAGES.map((s, i) => [s, LEDGER_STEPS[i]])) as Record<BindingStage, string>;
const EVIDENCE_LABEL: Record<BindingEvidence["kind"], string> = { pr: "PR", ci: "CI", deploy: "部署", verify: "验收", msg: "消息", shot: "截图" };
const MUTED = "text-xs text-sem-text-muted";
const FRONT = "relative z-10";

function Cells({ stage }: { stage: BindingStage }) {
  const cells = ledgerCells(stage);
  return (
    <span className="grid grid-cols-6 gap-1" aria-label={`落实到 ${STAGE_LABEL[stage]}`} data-ledger-stage={cells.join("")}>
      {cells.map((c, i) => (
        <span key={LEDGER_STEPS[i]} className="flex w-11 flex-col gap-1">
          <span className={`h-1.5 rounded-full transition-colors duration-300 ${CELL[c]}`} />
          <span className={`text-xs ${CELL_TEXT[c]}`}>{LEDGER_STEPS[i]}</span>
        </span>
      ))}
    </span>
  );
}

function Item({ it, kind }: { it: LedgerItem; kind: "issue" | "PR" }) {
  const v = it.url ? extLinkOf(it.url) : null;
  return v ? <KitExtLink value={v} {...(it.state ? { state: it.state } : {})} /> : <Badge variant="outline">{`${kind} #${it.n}`}</Badge>;
}

function Agents({ names }: { names: string[] }) {
  if (!names.length)
    return (
      <Badge variant="outline" dot="warning">
        还没派
      </Badge>
    );
  return (
    <span className="flex flex-wrap gap-1.5" data-ledger-agents={names.join(",")}>
      {names.map((n) => (
        <Badge key={n} variant="secondary" className="gap-1.5 py-0.5 pr-2.5 pl-0.5 text-sm font-medium">
          <KitAvatar face={{ kind: "agent", brand: n, seed: n }} name={n} size="xs" />
          {n}
        </Badge>
      ))}
    </span>
  );
}

// 截图一律 16:10 同宽, 点开新标签页看原图; 取不到画占位, 不塌版
function Shot({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <a href={url} {...EXTERNAL} className={`${FRONT} grid aspect-[16/10] w-32 shrink-0 place-items-center overflow-hidden rounded-md border border-sem-border bg-sem-muted transition-opacity hover:opacity-85`} title="看原图" data-ledger-shot="">
      {failed ? <ImageIcon aria-hidden className="size-5 text-sem-text-muted" /> : <img src={url} alt="截图" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />}
    </a>
  );
}

function Entry({ to }: { to: string }) {
  const inApp = to.startsWith("#/");
  return (
    <Button size="sm" variant="secondary" className={FRONT} asChild data-ledger-entry={to}>
      {inApp ? (
        <NavLink href={to}>
          <MousePointerClick />
          去实操
        </NavLink>
      ) : (
        <a href={to} {...EXTERNAL}>
          <ExternalLink />
          去实操
        </a>
      )}
    </Button>
  );
}

function Latest({ list }: { list: BindingEvidence[] }) {
  const e = list.filter((x) => x.kind !== "shot").reduce<BindingEvidence | undefined>((a, b) => (!a || b.at >= a.at ? b : a), undefined);
  if (!e) return null;
  const v = extLinkOf(e.ref);
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${MUTED}`}>
      {`${EVIDENCE_LABEL[e.kind]} · ${ago(e.at)}`}
      {v ? (
        <span className={FRONT}>
          <KitExtLink value={v} />
        </span>
      ) : (
        <span className="truncate text-sem-text">{e.ref}</span>
      )}
    </span>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className={MUTED}>{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">{children}</div>
    </>
  );
}

type Mark = { text: string; tone: KitTone };
function marksOf(r: LedgerRow): Mark[] {
  const flag = ledgerFlag(r);
  return [
    ...(r.fakeDone ? [{ text: "假完成", tone: "danger" as const }] : []),
    ...(r.review?.verdict === "pass" ? [{ text: "已通过", tone: "success" as const }] : []),
    ...(flag === "rejected" ? [{ text: "打回", tone: "danger" as const }] : flag === "waiting" ? [{ text: "待验收", tone: "warning" as const }] : []),
    ...(r.archived ? [{ text: r.archived.auto ? "自动归档" : "已归档", tone: "muted" as const }] : []),
  ];
}

type Acts = { onReview?: LedgerReviewFn; onArchive?: LedgerArchiveFn };
const actsOf = ({ onReview, onArchive }: Acts): Acts => ({ ...(onReview ? { onReview } : {}), ...(onArchive ? { onArchive } : {}) });

// 右栏定宽: 验收与归档按钮在上, 状态与时间在下, 每行同一列对齐
function Side({ r, onReview, onArchive }: { r: LedgerRow } & Acts) {
  return (
    <span className="flex w-52 flex-col items-end gap-2">
      {(onReview || onArchive) && (
        <span className="flex items-center gap-1">
          {onReview && <LedgerReview row={r} onReview={onReview} />}
          {onArchive && <LedgerArchiveButton row={r} onArchive={onArchive} />}
        </span>
      )}
      <span className="flex items-center gap-1.5">
        {marksOf(r).map((m) => (
          <Badge key={m.text} variant="outline" dot={KIT_BADGE[m.tone]}>
            {m.text}
          </Badge>
        ))}
        <span className={`${MUTED} tabular-nums`}>{ago(r.updatedAt)}</span>
      </span>
    </span>
  );
}

function Row({ r, ...acts }: { r: LedgerRow } & Acts) {
  const own = isLedgerRoom(r.room);
  const meta = own ? undefined : chats.meta(r.room);
  const room = meta ? titleOf(meta) : (r.roomTitle ?? r.room);
  const who = r.said ? `${r.said.name} · ${ago(r.said.ts)}` : "原话已撤回";
  const shots = r.evidence.filter((e) => e.kind === "shot").map((e) => e.ref);
  const proof = r.evidence.length > 0 || !!r.entry;
  const items = [...r.issueItems.map((it) => <Item key={`i${it.n}`} it={it} kind="issue" />), ...r.prItems.map((it) => <Item key={`p${it.n}`} it={it} kind="PR" />)];
  const rejected = r.review?.verdict === "reject" ? r.review : undefined;
  return (
    <KitRow
      lines={1}
      title={r.said?.title ?? r.said?.text ?? `${room} 第 ${r.seq} 条`}
      sub={[who, room, r.topicTitle ? `议题 ${r.topicTitle}` : ""].filter(Boolean).join(" · ")}
      arrow={false}
      {...(own ? {} : { href: link("chat", r.room, String(r.seq)) })}
      attrs={{ "data-ledger-row": `${r.room}:${r.seq}`, "data-ledger-fake": String(r.fakeDone), "data-ledger-flag": ledgerFlag(r) ?? "", "data-ledger-archived": r.archived ? (r.archived.auto ? "auto" : "manual") : "" }}
      actions={<Side r={r} {...actsOf(acts)} />}
      below={
        <div className="mt-2 grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
          <Line label="派给">
            <Agents names={r.agents} />
            <LedgerDispatch r={r} />
          </Line>
          <Line label="进度">
            <Cells stage={r.stage} />
            <span className={`${FRONT} flex flex-wrap items-center gap-1.5`}>{items.length ? items : <span className={MUTED}>还没有 issue / PR</span>}</span>
          </Line>
          <Line label="证据">
            {proof ? (
              <>
                {shots.map((u) => (
                  <Shot key={u} url={u} />
                ))}
                <span className="flex min-w-0 flex-col items-start gap-1.5">
                  <Latest list={r.evidence} />
                  {r.entry && <Entry to={r.entry} />}
                </span>
              </>
            ) : (
              <span className={MUTED}>还没有截图, 入口或证据</span>
            )}
          </Line>
          {rejected && (
            <Line label="打回">
              <span className="text-sm font-medium text-sem-danger" data-ledger-said-back="">
                {rejected.note}
              </span>
              <span className={MUTED}>{`主人 · ${ago(rejected.at)}`}</span>
            </Line>
          )}
        </div>
      }
    />
  );
}

/** 一行; 数据没变 (同一个对象) 时不重绘, 验收与进展只让变了的那行动。 */
export const LedgerRowView = memo(Row);
