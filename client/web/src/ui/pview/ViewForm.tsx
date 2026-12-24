import { VIEW_AUTO_DEBOUNCE_MS, VIEW_TYPED_FIELDS, type ViewField, type ViewNode, type ViewScalar } from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { Textarea } from "@hx/ui/ui/textarea";
import { useContext, useEffect, useRef, useState } from "react";
import { formInit, formOut, type FormValues } from "../../core/pview-fmt";
import { KitForm } from "../kit";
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

/**
 * 快速添加栏 (1.8, #1160, 照 NextTodo): 胶囊输入框钉在所在滚动区的底部, 回车用第一个动作提交, 成功后清空接着加; 不画标签与按钮。
 */
function QuickForm({ n }: { n: FormNode }) {
  const act = useContext(ActCtx);
  const f = n.fields[0]!;
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!v.trim() || busy) return;
    setBusy(true);
    try {
      if (await act(n.actions[0]!, { [f.name]: v.trim() })) setV("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-kit="quick-add" className="sticky bottom-0 z-10 -mx-1 bg-gradient-to-t from-sem-background from-60% to-transparent px-1 pt-3 pb-2">
      <Input
        aria-label={f.label}
        enterKeyHint="done"
        className="h-12 rounded-full border-transparent bg-sem-card px-5 text-base shadow-sm"
        placeholder={f.placeholder ?? f.label}
        value={v}
        disabled={busy}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), void send())}
      />
    </div>
  );
}

/** 表单: 字段横排换行, 动作按钮带上全部字段值; auto 为真时改一个字段就用第一个动作提交 (如间隔选择), 打字的字段停顿后才提交 (搜索框)。 */
export function ViewForm({ n }: { n: FormNode }) {
  return n.quick ? <QuickForm n={n} /> : <FullForm n={n} />;
}

function FullForm({ n }: { n: FormNode }) {
  const act = useContext(ActCtx);
  const [v, setV] = useState<FormValues>(() => formInit(n.fields));
  const cur = useRef(v);
  cur.current = v;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const set = (name: string, x: ViewScalar) => {
    const next = { ...cur.current, [name]: x };
    setV(next);
    if (!n.auto) return;
    clearTimeout(timer.current);
    const send = () => void act(n.actions[0]!, formOut(n.fields, cur.current));
    const typed = VIEW_TYPED_FIELDS.includes(n.fields.find((f) => f.name === name)?.type ?? "");
    if (typed) timer.current = setTimeout(send, VIEW_AUTO_DEBOUNCE_MS);
    else void act(n.actions[0]!, formOut(n.fields, next));
  };
  return (
    <KitForm
      fields={n.fields.map((f) => (
        // 多行文字占满一行, 列宽可以收窄 (Field 是 grid, 默认列按内容的固定宽度撑出表单; 组件库截图发现, #219)
        <Field key={f.name} label={f.label} description={f.hint} className={f.type === "textarea" ? "w-full min-w-0 grid-cols-[minmax(0,1fr)]" : "w-auto min-w-0"}>
          <Input1 f={f} v={v[f.name] ?? ""} set={(x) => set(f.name, x)} />
        </Field>
      ))}
      actions={!n.auto && n.actions.map((a, i) => <ActionButton key={`${a.call}-${i}`} a={a} form={() => formOut(n.fields, cur.current)} />)}
    />
  );
}
