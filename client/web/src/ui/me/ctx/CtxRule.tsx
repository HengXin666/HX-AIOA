import { CTX_MASK_TEXT, CTX_MATCH_KINDS, CTX_REDACT_TEXT, CTX_RULE_ACTIONS, type CtxMatch, type CtxMatchKind, type CtxRuleAction, type CtxRuleDraft } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Label } from "@hx/ui/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { ChevronDown, Trash2, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { chats, titleOf } from "../../../core/chats";
import { KitPeoplePicker } from "../../kit";
import { usePeople } from "../../people/use-people";
import { useNameOf } from "./CtxMention";
import { ACTION_LABEL, KIND_LABEL, roomTitle, ruleError, withAction } from "./ctx-model";

const LIST_SHOWN = 2;
const ANY = "不限";
const short = (names: string[]) => (names.length ? `${names.slice(0, LIST_SHOWN).join(", ")}${names.length > LIST_SHOWN ? ` 等 ${names.length} 个` : ""}` : ANY);

// 条件里空数组与空串都等于 "不限", 存之前去掉
function setWhen(r: CtxRuleDraft, p: Partial<CtxMatch>): CtxRuleDraft {
  const w: CtxMatch = { ...r.when, ...p };
  for (const k of ["from", "rooms", "kinds"] as const) if (!w[k]?.length) delete w[k];
  if (w.text === "") delete w.text;
  return { ...r, when: w };
}

function setWith(r: Extract<CtxRuleDraft, { do: "mask" | "redact" }>, v: string): CtxRuleDraft {
  const { with: _old, ...rest } = r;
  return (v ? { ...rest, with: v } : rest) as CtxRuleDraft;
}

/** 一条规则: 先写命中条件 (只有打码可以都不填, 即全部消息), 再选动作与它的参数。 */
export function CtxRuleEdit({ rule, index, onChange, onRemove }: { rule: CtxRuleDraft; index: number; onChange: (r: CtxRuleDraft) => void; onRemove: () => void }) {
  const { people, scope } = usePeople();
  const nameOf = useNameOf();
  const snap = useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
  const [picking, setPicking] = useState(false);
  const w = rule.when;
  const rooms = new Set(w.rooms ?? []);
  const kinds = new Set(w.kinds ?? []);
  const flipKind = (k: CtxMatchKind, on: boolean) => onChange(setWhen(rule, { kinds: CTX_MATCH_KINDS.filter((x) => (x === k ? on : kinds.has(x))) }));
  const flipRoom = (c: string, on: boolean) => onChange(setWhen(rule, { rooms: on ? [...rooms, c] : [...rooms].filter((x) => x !== c) }));
  const roomName = (c: string) => roomTitle(snap.chats, c);
  const problem = ruleError(rule);

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-3" data-ctx-rule={index}>
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">规则 {index + 1}</span>
        <span className="flex-1" />
        <Button size="icon-xs" variant="ghost" aria-label="删掉这条规则" onClick={onRemove}>
          <Trash2 />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="来自">
          <div className="flex items-center gap-1">
            <Button variant="outline" className="min-w-0 flex-1 justify-between font-normal" onClick={() => setPicking(true)}>
              <span className="truncate">{short((w.from ?? []).map(nameOf))}</span>
              <ChevronDown className="text-muted-foreground" />
            </Button>
            {!!w.from?.length && (
              <Button size="icon" variant="ghost" aria-label="不限来自谁" onClick={() => onChange(setWhen(rule, { from: [] }))}>
                <X />
              </Button>
            )}
          </div>
        </Field>
        <Field label="在群">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="w-full justify-between font-normal">
                <span className="truncate">{short([...rooms].map(roomName))}</span>
                <ChevronDown className="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 w-(--radix-dropdown-menu-trigger-width) overflow-y-auto">
              {snap.chats.map((c) => (
                <DropdownMenuCheckboxItem key={c.channel} checked={rooms.has(c.channel)} onCheckedChange={(v) => flipRoom(c.channel, v === true)} onSelect={(e) => e.preventDefault()}>
                  {titleOf(c)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </Field>
      </div>
      <Field label="消息类型" description="都不勾 = 不限">
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {CTX_MATCH_KINDS.map((k) => (
            <Label key={k} className="flex items-center gap-2 text-sm font-normal">
              <Checkbox checked={kinds.has(k)} onCheckedChange={(v) => flipKind(k, v === true)} />
              {KIND_LABEL[k]}
            </Label>
          ))}
        </div>
      </Field>
      <Field label="正文匹配 (正则)" description="留空 = 不限">
        <Input value={w.text ?? ""} placeholder="如 密码|token" className="font-mono" onChange={(e) => onChange(setWhen(rule, { text: e.target.value }))} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="命中后">
          <Select value={rule.do} onValueChange={(v) => onChange(withAction(rule, v as CtxRuleAction))}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CTX_RULE_ACTIONS.map((a) => (
                <SelectItem key={a} value={a}>
                  {ACTION_LABEL[a]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {rule.do === "mask" && (
          <Field label="替换成">
            <Input value={rule.with ?? ""} placeholder={CTX_MASK_TEXT} onChange={(e) => onChange(setWith(rule, e.target.value))} />
          </Field>
        )}
        {rule.do === "alias" && (
          <Field label="新名字">
            <Input value={rule.as} placeholder="如 同事 A" onChange={(e) => onChange({ ...rule, as: e.target.value })} />
          </Field>
        )}
        {rule.do === "redact" && (
          <Field label="打码的片段 (正则)">
            <Input value={rule.pattern} placeholder="如 \d{11}" className="font-mono" onChange={(e) => onChange({ ...rule, pattern: e.target.value })} />
          </Field>
        )}
      </div>
      {rule.do === "redact" && (
        <Field label="替换成">
          <Input value={rule.with ?? ""} placeholder={CTX_REDACT_TEXT} onChange={(e) => onChange(setWith(rule, e.target.value))} />
        </Field>
      )}
      {rule.do === "drop" && <p className="text-xs text-muted-foreground">命中的消息对令牌像没发过, 以它为锚点也是 404。</p>}
      {problem && <p className="text-xs text-destructive">{problem}</p>}
      <KitPeoplePicker
        open={picking}
        onOpenChange={setPicking}
        title="来自这些人"
        people={people}
        scope={scope}
        initialPicked={w.from ?? []}
        confirmText={(n) => (n ? `选定 ${n} 人` : "选定")}
        onDone={(ids) => onChange(setWhen(rule, { from: ids }))}
      />
    </section>
  );
}
