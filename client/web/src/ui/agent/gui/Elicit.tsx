import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { MessageCircleQuestion } from "lucide-react";
import { useState } from "react";
import { accept, CANCEL, DECLINE, initial, type Elicit, type ElicitResult, type Field as F, type Values } from "../../../agentgui/elicit";

// Agent 的提问表单 (ACP elicitation, 对齐 t3code 的 elicitation 表单): 输入框上方一张卡, 提交 / 不回答 / 取消
type Props = { ask: Elicit; more: number; onAnswer: (r: ElicitResult) => void };

function Control({ f, v, set }: { f: F; v: Values[string] | undefined; set: (x: Values[string]) => void }) {
  const id = `el-${f.name}`;
  if (f.kind === "bool") return <Switch id={id} checked={v === true} onCheckedChange={(c) => set(c === true)} />;
  if (f.kind === "choice")
    return (
      <Select value={typeof v === "string" && v ? v : undefined} onValueChange={set}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="请选择" />
        </SelectTrigger>
        <SelectContent>
          {(f.options ?? []).map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  if (f.kind === "multi") {
    const on = Array.isArray(v) ? v : [];
    return (
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {(f.options ?? []).map((o) => (
          <label key={o.value} className="flex items-center gap-1.5 text-sm">
            <Checkbox checked={on.includes(o.value)} onCheckedChange={(c) => set(c === true ? [...on, o.value] : on.filter((x) => x !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
    );
  }
  const numeric = f.kind === "number" || f.kind === "integer";
  return <Input id={id} type={numeric ? "number" : "text"} inputMode={numeric ? "decimal" : undefined} value={typeof v === "string" ? v : ""} onChange={(e) => set(e.target.value)} />;
}

export function ElicitCard({ ask, more, onAnswer }: Props) {
  const [vals, setVals] = useState<Values>(() => initial(ask.fields));
  const [err, setErr] = useState<Record<string, string>>({});
  const submit = () => {
    const r = accept(ask.fields, vals);
    if ("err" in r) return setErr(r.err);
    onAnswer(r.result);
  };
  return (
    <form
      data-testid="elicit-card"
      role="dialog"
      aria-label="Agent 提问"
      className="mb-1.5 w-full rounded-xl border border-info/60 bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <MessageCircleQuestion className="size-4 shrink-0 text-info" />
        <span className="shrink-0 text-sm font-semibold text-foreground">Agent 想问你</span>
        {more > 0 && <span className="shrink-0 text-xs text-muted-foreground">还有 {more} 个</span>}
      </div>
      <p className="mt-1.5 text-sm whitespace-pre-wrap text-foreground">{ask.message}</p>
      {ask.fields.length > 0 && (
        <div className="mt-2.5 flex max-h-72 flex-col gap-3 overflow-auto">
          {ask.fields.map((f) => (
            <Field key={f.name} label={f.label} description={f.desc} error={err[f.name]} required={f.required} htmlFor={`el-${f.name}`} orientation={f.kind === "bool" ? "horizontal" : undefined}>
              <Control f={f} v={vals[f.name]} set={(x) => setVals((o) => ({ ...o, [f.name]: x }))} />
            </Field>
          ))}
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm">
          {ask.fields.length ? "提交" : "确定"}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onAnswer({ action: DECLINE })}>
          不回答
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onAnswer({ action: CANCEL })}>
          取消
        </Button>
      </div>
    </form>
  );
}
