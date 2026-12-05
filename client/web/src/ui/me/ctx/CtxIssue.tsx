import { CTX_PERMS, CTX_TTL_MAX_DAYS, type CtxGrantIssued, type CtxPerm, type CtxProduct } from "@hx-aioa/protocol";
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
import { KitFold, KitNotice } from "../../kit";
import { errText } from "../parts";
import { MentionField } from "./CtxMention";
import { ProductFace, ProductPicker } from "./CtxProduct";
import { ScopePicker } from "./CtxScope";
import { EMPTY_DRAFT, FOLDED_FIELDS, NAME_MAX, PERM_HINT, PERM_LABEL, PRODUCT_INFO, SEND_JOIN_HINT, checkIssue, pickProduct, type IssueDraft, type IssueField } from "./ctx-model";

const NO_FILTER = "_none";
const PROMPT_MAX_H = 260;
const TOKEN_PEEK = 4;
const CONFLICT = 409;
type Issued = CtxGrantIssued & { product: CtxProduct };

/** 颁发弹层两步 (#413): 选产品与选项, "下一步" 颁发; 再给这个产品的接入语与明文令牌, 只显示一次, 关掉即丢。 */
// room: 预填范围为这个群 (群资料的一键颁发)
export function CtxIssue({ open, onOpenChange, ttlDefault, room }: { open: boolean; onOpenChange: (o: boolean) => void; ttlDefault?: number; room?: string | null }) {
  const [d, setD] = useState<IssueDraft>(EMPTY_DRAFT);
  const [bad, setBad] = useState<{ field?: IssueField; text: string }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  useEffect(() => {
    if (!open) return;
    setD(room ? { ...EMPTY_DRAFT, scope: { kind: "room", channel: room } } : EMPTY_DRAFT);
    setBad({ text: "" });
    setIssued(null);
  }, [open, room]);

  const submit = async () => {
    const c = checkIssue(d);
    if (!c.ok) return setBad({ field: c.field, text: c.error });
    setBusy(true);
    setBad({ text: "" });
    try {
      setIssued({ ...(await ctx.issue(c.req)), product: c.req.product ?? "other" });
    } catch (e) {
      // 重名是 409, 写在名称下面
      setBad(e instanceof ApiError && e.status === CONFLICT ? { field: "name", text: e.message } : { text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" onInteractOutside={(e) => issued && e.preventDefault()}>
        {issued ? <IssuedStep issued={issued} onClose={() => onOpenChange(false)} /> : <FormStep d={d} setD={setD} bad={bad} ttlDefault={ttlDefault} />}
        {!issued && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button disabled={busy} onClick={() => void submit()} data-ctx-submit="">
              {busy ? "正在颁发..." : "下一步"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FormStep({ d, setD, bad, ttlDefault }: { d: IssueDraft; setD: (f: (x: IssueDraft) => IssueDraft) => void; bad: { field?: IssueField; text: string }; ttlDefault?: number }) {
  const filters = useCtxFilters();
  const set = (p: Partial<IssueDraft>) => setD((x) => ({ ...x, ...p }));
  const flip = (p: CtxPerm, on: boolean) => set({ perms: CTX_PERMS.filter((x) => (x === p ? on : d.perms.includes(x))) });
  const err = (f: IssueField) => (bad.field === f ? bad.text : undefined);
  const foldErr = !!bad.field && FOLDED_FIELDS.includes(bad.field);
  return (
    <>
      <DialogHeader>
        <DialogTitle>接入外部 Agent</DialogTitle>
        <DialogDescription>第 1 步, 共 2 步: 选接入什么, 下一步颁发令牌并给出这个产品的接入语。令牌看到的 = 我看得到的 ∩ 范围 ∩ 过滤器。</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <Field label="接入什么" error={err("product")}>
          <ProductPicker value={d.product} onChange={(p) => setD((x) => pickProduct(x, p))} invalid={bad.field === "product"} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="名称" aside={`${[...d.name.trim()].length}/${NAME_MAX}`} description="群里显示为 我的名字 + 的 + 名称" error={err("name")}>
            <Input value={d.name} placeholder="如 Codex" onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label="范围" description="新加进这个范围的群自动可见" error={err("scope")}>
            <ScopePicker value={d.scope} onChange={(scope) => set({ scope })} invalid={bad.field === "scope"} />
          </Field>
        </div>
        <Field label="权限" error={err("perms")}>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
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
        <KitFold key={foldErr ? "open" : "fold"} title="更多选项" summary="谁能 @, 过滤器, 有效期" defaultOpen={foldErr}>
          <div className="flex flex-col gap-4 pt-2">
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
          </div>
        </KitFold>
        {bad.text && !bad.field && <p className="text-xs text-destructive">{bad.text}</p>}
      </div>
    </>
  );
}

function IssuedStep({ issued, onClose }: { issued: Issued; onClose: () => void }) {
  const title = PRODUCT_INFO[issued.product].title;
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <ProductFace product={issued.product} />
          已颁发 {issued.grant.name}
        </DialogTitle>
        <DialogDescription>第 2 步, 共 2 步: 把接入语原样发给 {title}, 它会装好 hxaioa, 登录并开始等 @。接入语在 我 → 提示词 里可以改。</DialogDescription>
      </DialogHeader>
      <KitNotice tone="warning">明文令牌只显示这一次, 关掉弹层后再也看不到; 丢了就吊销重发。</KitNotice>
      <CopyField label={`${title} 接入语 (含令牌)`} value={issued.prompt} multiline maxHeight={PROMPT_MAX_H} onCopy={() => toast.success("接入语已复制")} data-ctx-prompt="" />
      <CopyField label="令牌" value={issued.token} masked maskPeek={TOKEN_PEEK} mono onCopy={() => toast.success("令牌已复制")} />
      <DialogFooter>
        <Button onClick={onClose}>我已复制, 关闭</Button>
      </DialogFooter>
    </>
  );
}
