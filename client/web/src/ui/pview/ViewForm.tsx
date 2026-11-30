import type { ViewField, ViewNode, ViewScalar } from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { Textarea } from "@hx/ui/ui/textarea";
import { useContext, useRef, useState } from "react";
import { formInit, formOut, type FormValues } from "../../core/pview-fmt";
import { ActCtx, ActionButton } from "./ctx";

type FormNode = Extract<ViewNode, { t: "form" }>;
const INPUT_TYPE = { number: "number", phone: "tel", code: "text", text: "text" } as const;
const NUMERIC = new Set(["number", "phone", "code"]);
const TEXTAREA_ROWS = 6;

function Input1({ f, v, set }: { f: ViewField; v: ViewScalar; set: (x: ViewScalar) => void }) {
  if (f.type === "switch") return <Switch size="sm" aria-label={f.label} checked={v === true} onCheckedChange={set} />;
  if (f.type === "select")
    return (
      <Select value={String(v)} onValueChange={set}>
        <SelectTrigger size="sm" className="min-w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {f.options!.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  if (f.type === "textarea")
    return <Textarea className="w-[32rem] max-w-full font-mono text-xs" rows={TEXTAREA_ROWS} placeholder={f.placeholder} value={String(v)} onChange={(e) => set(e.target.value)} />;
  return (
    <Input
      size="sm"
      type={INPUT_TYPE[f.type]}
      inputMode={NUMERIC.has(f.type) ? "numeric" : undefined}
      autoComplete={f.type === "code" ? "one-time-code" : undefined}
      placeholder={f.placeholder}
      min={f.min}
      max={f.max}
      value={String(v)}
      onChange={(e) => set(e.target.value)}
    />
  );
}

/** 表单: 字段横排换行, 动作按钮带上全部字段值; auto 为真时改一个字段就用第一个动作提交 (如间隔选择)。 */
export function ViewForm({ n }: { n: FormNode }) {
  const act = useContext(ActCtx);
  const [v, setV] = useState<FormValues>(() => formInit(n.fields));
  const cur = useRef(v);
  cur.current = v;
  const set = (name: string, x: ViewScalar) => {
    const next = { ...cur.current, [name]: x };
    setV(next);
    if (n.auto) void act(n.actions[0]!, formOut(n.fields, next));
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      {n.fields.map((f) => (
        <Field key={f.name} label={f.label} description={f.hint} className="w-auto min-w-0">
          <Input1 f={f} v={v[f.name] ?? ""} set={(x) => set(f.name, x)} />
        </Field>
      ))}
      {!n.auto &&
        n.actions.map((a, i) => <ActionButton key={`${a.call}-${i}`} a={a} form={() => formOut(n.fields, cur.current)} />)}
    </div>
  );
}
