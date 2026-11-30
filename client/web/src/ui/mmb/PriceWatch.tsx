import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Plus, Tag } from "lucide-react";
import { useState } from "react";
import { TXT_LOADING } from "../../core/constants";
import { mmb, newWatchId } from "../../core/mmb";
import { Quiet } from "../overview/parts";
import { dropped, hitTarget, MINUTE, MUTED, sortRows, useClock, useMmb } from "./model";
import { AcctPanel } from "./AcctPanel";
import { RunHeader } from "./RunHeader";
import { WatchEdit } from "./WatchEdit";
import { WatchRow } from "./WatchRow";

const DEFAULT_LIMIT = 100;
type Editing = { id: string; fresh: boolean } | null;

/** 慢慢买比价看板 (空间组件 price_watch): 本账号的慢慢买登录与间隔, 采集进度, 汇总, 监控项列表与增删改。 */
export function PriceWatch({ limit = DEFAULT_LIMIT }: { limit?: number }) {
  const v = useMmb();
  const now = useClock(MINUTE);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [edit, setEdit] = useState<Editing>(null);
  const [del, setDel] = useState<string | null>(null);
  const rows = sortRows(v.rows).slice(0, limit);
  const byId = new Map(v.rows.map((r) => [r.id, r]));
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const editing = edit && (edit.fresh ? undefined : byId.get(edit.id)?.w);
  const deleting = del ? byId.get(del) : undefined;
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <AcctPanel acct={v.acct} every={v.run?.every} />
      <RunHeader run={v.run} titleOf={(id) => byId.get(id)?.w.title} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary">监控 {v.rows.length} 项</Badge>
        <Badge variant="outline" dot="success">
          降价 {v.rows.filter(dropped).length} 项
        </Badge>
        <Badge variant="outline" dot="info">
          到价 {v.rows.filter(hitTarget).length} 项
        </Badge>
        <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setEdit({ id: newWatchId(), fresh: true })}>
          <Plus />
          添加
        </Button>
      </div>
      {v.error && !v.rows.length && <p className="text-xs text-destructive">{v.error}</p>}
      {rows.length ? (
        <div className="flex flex-col gap-2 @3xl:gap-0 @3xl:divide-y @3xl:divide-border @3xl:overflow-hidden @3xl:rounded-lg @3xl:border @3xl:border-border">
          {rows.map((r) => (
            <WatchRow key={r.id} r={r} now={now} open={open.has(r.id)} toggle={() => toggle(r.id)} onEdit={() => setEdit({ id: r.id, fresh: false })} onDelete={() => setDel(r.id)} />
          ))}
        </div>
      ) : v.loaded ? (
        <Quiet icon={<Tag />}>还没有监控项, 点 "添加" 开始盯价</Quiet>
      ) : (
        <p className={`py-3 ${MUTED}`}>{TXT_LOADING}</p>
      )}
      {v.rows.length > rows.length && <p className={MUTED}>只显示前 {rows.length} 项</p>}
      {edit && <WatchEdit key={edit.id} id={edit.id} old={editing || undefined} onClose={() => setEdit(null)} />}
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDel(null)}
          title={`删除 ${deleting.w.title}?`}
          description="删除后不再查这一项, 已有的走势一并不再显示。"
          confirmLabel="删除"
          tone="destructive"
          onConfirm={() => void mmb.remove(deleting.id)}
        />
      )}
    </div>
  );
}
