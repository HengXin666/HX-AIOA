import type { CtxFilter, CtxGrant } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Ellipsis, Filter, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { chats } from "../../../core/chats";
import { TXT_LOADING } from "../../../core/constants";
import { ctx, useCtxFilters } from "../../../core/ctx";
import { KitBlock, KitRow, KitRowGroup } from "../../kit";
import { errText } from "../parts";
import { useNameOf } from "./CtxMention";
import { CtxPreview } from "./CtxPreview";
import { CtxRuleEdit } from "./CtxRule";
import { NEW_RULE, filterUsers, readyFilter, roomTitle, ruleError, ruleSummary, type CtxFilterDraft } from "./ctx-model";

const ID_LEN = 8;
const SUMMARY_SHOWN = 2;
const newId = () => `f_${crypto.randomUUID().replace(/-/g, "").slice(0, ID_LEN)}`;
const blank = (): CtxFilterDraft => ({ id: newId(), name: "", v: 1, rules: [NEW_RULE] });

/** 编辑一个过滤器: 左边规则, 右边拿群里最近的消息实时预览; 整体写入 (PUT)。 */
function FilterEdit({ filter, onClose }: { filter: CtxFilterDraft | null; onClose: () => void }) {
  const [d, setD] = useState<CtxFilterDraft>(blank);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!filter) return;
    setD(filter);
    setErr("");
  }, [filter]);
  const unready = d.rules.map(ruleError).find(Boolean);
  const setRule = (i: number, r: CtxFilterDraft["rules"][number] | null) => setD((x) => ({ ...x, rules: r ? x.rules.map((y, j) => (j === i ? r : y)) : x.rules.filter((_, j) => j !== i) }));
  const save = async () => {
    if (!d.name.trim()) return setErr("给过滤器起个名字");
    if (unready) return setErr(unready);
    setBusy(true);
    try {
      await ctx.putFilter({ ...readyFilter(d), name: d.name.trim() });
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={filter !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{d.name.trim() || "新过滤器"}</DialogTitle>
          <DialogDescription>规则按顺序执行: 丢弃与屏蔽命中即停, 打码与换名字可以叠加。引用摘要, 合并转发, 搜索与触发包都过同一遍。</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[65vh] min-h-0 grid-cols-2 gap-4">
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-1">
            <Field label="名称">
              <Input value={d.name} placeholder="如 不给外人看的" onChange={(e) => setD((x) => ({ ...x, name: e.target.value }))} />
            </Field>
            {d.rules.map((r, i) => (
              <CtxRuleEdit key={i} rule={r} index={i} onChange={(nr) => setRule(i, nr)} onRemove={() => setRule(i, null)} />
            ))}
            <Button variant="outline" size="sm" className="self-start" onClick={() => setD((x) => ({ ...x, rules: [...x.rules, NEW_RULE] }))}>
              <Plus />
              加一条规则
            </Button>
          </div>
          <CtxPreview filter={readyFilter(d)} />
        </div>
        {err && <p className="text-xs text-destructive">{err}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button disabled={busy || !!unready} onClick={() => void save()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 过滤器区块: 列表, 新建 / 编辑 (带预览), 删除; 还被令牌引用时服务端 409, 原因写在那一行下面。 */
export function CtxFilters({ grants }: { grants: readonly CtxGrant[] }) {
  const filters = useCtxFilters();
  const nameOf = useNameOf();
  const snap = useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
  const roomOf = (c: string) => roomTitle(snap.chats, c);
  const [editing, setEditing] = useState<CtxFilterDraft | null>(null);
  const [dropping, setDropping] = useState<CtxFilter | null>(null);
  const [rowErr, setRowErr] = useState<Record<string, string>>({});

  const drop = async (f: CtxFilter) => {
    try {
      await ctx.dropFilter(f.id);
      toast.success(`已删除 ${f.name}`);
    } catch (e) {
      setRowErr((x) => ({ ...x, [f.id]: errText(e) }));
    }
    setDropping(null);
  };

  return (
    <KitBlock
      title="过滤器"
      icon={<Filter />}
      count={filters?.length ?? 0}
      hint="令牌引用过滤器读消息: 丢弃, 屏蔽正文, 打码片段, 换名字; Agent 看不到规则本身"
      action={
        <Button size="sm" variant="outline" onClick={() => setEditing(blank())} data-ctx-filter-new="">
          <Plus />
          新建
        </Button>
      }
    >
      {!filters ? (
        <p className="py-3 text-xs text-muted-foreground">{TXT_LOADING}</p>
      ) : !filters.length ? (
        <p className="py-3 text-xs text-muted-foreground">还没有过滤器。</p>
      ) : (
        <KitRowGroup empty={false}>
          {filters.map((f) => {
            const used = filterUsers(f.id, grants);
            return (
              <KitRow
                key={f.id}
                title={f.name}
                attrs={{ "data-ctx-filter": f.id }}
                lines={3}
                sub={
                  <>
                    {f.rules.slice(0, SUMMARY_SHOWN).map((r, i) => (
                      <span key={i} className="block truncate">
                        {ruleSummary(r, nameOf, roomOf)}
                      </span>
                    ))}
                    <span className="block truncate">
                      {f.rules.length} 条规则 · {used.length ? `${used.map((g) => g.name).join(", ")} 在用` : "没有令牌在用"}
                    </span>
                    {rowErr[f.id] && <span className="block text-destructive">{rowErr[f.id]}</span>}
                  </>
                }
                actions={
                  <>
                    <Button size="icon-xs" variant="ghost" aria-label="编辑与预览" onClick={() => setEditing(f)} data-ctx-filter-edit={f.id}>
                      <Pencil />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-xs" variant="ghost" aria-label="更多">
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem variant="destructive" onSelect={() => setDropping(f)}>
                          <Trash2 />
                          删除
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                }
              />
            );
          })}
        </KitRowGroup>
      )}
      <FilterEdit filter={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={dropping !== null}
        onOpenChange={(o) => !o && setDropping(null)}
        title={`删除过滤器 ${dropping?.name ?? ""}?`}
        description="还有令牌在用时删不掉, 先吊销在用的令牌。"
        confirmLabel="删除"
        tone="destructive"
        onConfirm={() => (dropping ? drop(dropping) : undefined)}
      />
    </KitBlock>
  );
}
