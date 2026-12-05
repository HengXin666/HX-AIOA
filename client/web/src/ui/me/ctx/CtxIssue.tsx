import { CTX_PERMS, CTX_TTL_MAX_DAYS, type CtxGrantIssued, type CtxPerm } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { CopyField } from "@hx/ui/ui/copy-field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Label } from "@hx/ui/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "../../../core/auth";
import { ctx, useCtxFilters } from "../../../core/ctx";
import { KitNotice } from "../../kit";
import { errText } from "../parts";
import { MentionField } from "./CtxMention";
import { ScopePicker } from "./CtxScope";
import { EMPTY_DRAFT, NAME_MAX, PERM_HINT, PERM_LABEL, SEND_JOIN_HINT, checkIssue, type IssueCheck, type IssueDraft } from "./ctx-model";

const NO_FILTER = "_none";
const PROMPT_MAX_H = 220;
const TOKEN_PEEK = 4;
const CONFLICT = 409;
type FieldKey = Extract<IssueCheck, { ok: false }>["field"];

/** 颁发弹层: 表单 → 成功后只显示一次明文令牌与接入语; 关掉即丢, 再打开是新表单。 */
// room: 预填范围为这个群 (群资料的一键颁发)
export function CtxIssue({ open, onOpenChange, ttlDefault, room }: { open: boolean; onOpenChange: (o: boolean) => void; ttlDefault?: number; room?: string | null }) {
  const filters = useCtxFilters();
  const [d, setD] = useState<IssueDraft>(EMPTY_DRAFT);
  const [bad, setBad] = useState<{ field?: FieldKey; text: string }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<CtxGrantIssued | null>(null);
  useEffect(() => {
    if (!open) return;
    setD(room ? { ...EMPTY_DRAFT, scope: { kind: "room", channel: room } } : EMPTY_DRAFT);
    setBad({ text: "" });
    setIssued(null);
  }, [open, room]);
  const set = (p: Partial<IssueDraft>) => setD((x) => ({ ...x, ...p }));
  const flip = (p: CtxPerm, on: boolean) => set({ perms: CTX_PERMS.filter((x) => (x === p ? on : d.perms.includes(x))) });
  const err = (f: FieldKey) => (bad.field === f ? bad.text : undefined);

  const submit = async () => {
    const c = checkIssue(d);
    if (!c.ok) return setBad({ field: c.field, text: c.error });
    setBusy(true);
    setBad({ text: "" });
    try {
      setIssued(await ctx.issue(c.req));
    } catch (e) {
      // 重名是 409, 写在名称下面
      setBad(e instanceof ApiError && e.status === CONFLICT ? { field: "name", text: e.message } : { text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" onInteractOutside={(e) => issued && e.preventDefault()}>
        {issued ? (
          <>
            <DialogHeader>
              <DialogTitle>已颁发 {issued.grant.name}</DialogTitle>
              <DialogDescription>把接入语原样发给本地 Agent, 它会装好 hxaioa 并开始监听。</DialogDescription>
            </DialogHeader>
            <KitNotice tone="warning">明文令牌只显示这一次, 关掉弹层后再也看不到; 丢了就吊销重发。</KitNotice>
            <CopyField label="接入语 (含令牌)" value={issued.prompt} multiline maxHeight={PROMPT_MAX_H} onCopy={() => toast.success("接入语已复制")} data-ctx-prompt="" />
            <CopyField label="令牌" value={issued.token} masked maskPeek={TOKEN_PEEK} mono onCopy={() => toast.success("令牌已复制")} />
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>我已复制, 关闭</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>颁发外接令牌</DialogTitle>
              <DialogDescription>令牌看到的 = 我看得到的 ∩ 范围 ∩ 过滤器; 群里显示的本地 Agent 名字由服务端给出。</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <Field label="名称" aside={`${[...d.name.trim()].length}/${NAME_MAX}`} error={err("name")}>
                <Input value={d.name} placeholder="如 Codex" onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="范围" description="新加进这个范围的群自动可见" error={err("scope")}>
                <ScopePicker value={d.scope} onChange={(scope) => set({ scope })} invalid={bad.field === "scope"} />
              </Field>
              <Field label="权限" error={err("perms")}>
                <div className="flex flex-col gap-2">
                  {CTX_PERMS.map((p) => (
                    <Label key={p} className="flex items-center gap-2 text-sm font-normal">
                      <Checkbox checked={d.perms.includes(p)} onCheckedChange={(v) => flip(p, v === true)} data-ctx-perm={p} />
                      {PERM_LABEL[p]}
                      <span className="text-xs text-muted-foreground">{PERM_HINT[p]}</span>
                    </Label>
                  ))}
                </div>
              </Field>
              {d.perms.includes("send") && <KitNotice tone="primary">{SEND_JOIN_HINT}</KitNotice>}
              <MentionField value={{ mode: d.mode, users: d.users }} onChange={(v) => set({ mode: v.mode, users: v.users })} error={err("mention")} />
              <div className="grid grid-cols-2 gap-3">
                <Field label="过滤器" description="可选, 在设置页下方管理">
                  <Select value={d.filter || NO_FILTER} onValueChange={(v) => set({ filter: v === NO_FILTER ? "" : v })}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_FILTER}>不过滤</SelectItem>
                      {filters?.map((f) => (
                        <SelectItem key={f.id} value={f.id}>
                          {f.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="有效期 (天)" description={`最长 ${CTX_TTL_MAX_DAYS} 天`} error={err("ttl")}>
                  <Input inputMode="numeric" value={d.ttl} placeholder={ttlDefault ? `默认 ${ttlDefault}` : "留空用默认"} onChange={(e) => set({ ttl: e.target.value })} />
                </Field>
              </div>
              {bad.text && !bad.field && <p className="text-xs text-destructive">{bad.text}</p>}
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button disabled={busy} onClick={() => void submit()} data-ctx-submit="">
                {busy ? "正在颁发..." : "颁发"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
