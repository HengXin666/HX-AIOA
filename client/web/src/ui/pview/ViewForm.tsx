import {
  VIEW_AUTO_DEBOUNCE_MS,
  VIEW_TYPED_FIELDS,
  type ViewField,
  type ViewNode,
  type ViewScalar,
} from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { Textarea } from "@hx/ui/ui/textarea";
import { useContext, useEffect, useRef, useState } from "react";
import { formInit, formOut, type FormValues } from "../../core/pview-fmt";
import { Button } from "@hx/ui/ui/button";
import { KitForm, KitOverlay } from "../kit";
import { AccentCtx, accentStyle, ActCtx, ActionButton } from "./ctx";

type FormNode = Extract<ViewNode, { t: "form" }>;
const INPUT_TYPE = {
  number: "number",
  phone: "tel",
  code: "text",
  text: "text",
} as const;
const NUMERIC = new Set(["number", "phone", "code"]);
const TEXTAREA_ROWS = 6;

const STARS = 10;
/** 星级 (#2204): 一排星, 点第 n 颗打 n 分, 再点当前那颗清回 0; 旁边写这一分的说法 (options, 如 "8 力荐"), 0 写 "未评分"。 */
function Stars({
  f,
  v,
  set,
}: {
  f: ViewField;
  v: ViewScalar;
  set: (x: ViewScalar) => void;
}) {
  const max = f.max ?? STARS;
  const cur = Number(v) || 0;
  const word = f.options?.find((o) => o.value === String(cur))?.label;
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="radiogroup"
      aria-label={f.label}
    >
      <div className="flex">
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={n === cur}
            aria-label={`${n} 分`}
            onClick={() => set(n === cur ? 0 : n)}
            className={`cursor-pointer px-0.5 text-lg leading-none outline-none focus-visible:ring-2 focus-visible:ring-sem-accent ${n <= cur ? "text-sem-accent" : "text-sem-text-muted/40"}`}
          >
            {n <= cur ? "★" : "☆"}
          </button>
        ))}
      </div>
      <span className="text-sm text-sem-text-muted tabular-nums">
        {cur ? `${cur} ${word ?? ""}`.trim() : "未评分"}
      </span>
    </div>
  );
}

function Input1({
  f,
  v,
  set,
}: {
  f: ViewField;
  v: ViewScalar;
  set: (x: ViewScalar) => void;
}) {
  if (f.type === "stars") return <Stars f={f} v={v} set={set} />;
  if (f.type === "switch")
    return (
      <Switch
        size="sm"
        aria-label={f.label}
        checked={v === true}
        onCheckedChange={set}
      />
    );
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
    return (
      <Textarea
        className="w-[32rem] max-w-full font-mono text-xs"
        rows={TEXTAREA_ROWS}
        placeholder={f.placeholder}
        value={String(v)}
        onChange={(e) => set(e.target.value)}
      />
    );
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
    <div
      data-kit="quick-add"
      className="sticky bottom-0 z-10 -mx-1 bg-gradient-to-t from-sem-background from-60% to-transparent px-1 pt-3 pb-2"
    >
      <Input
        aria-label={f.label}
        enterKeyHint="done"
        className="h-12 rounded-full border-transparent bg-sem-card px-5 text-base shadow-sm"
        placeholder={f.placeholder ?? f.label}
        value={v}
        disabled={busy}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) =>
          e.key === "Enter" &&
          !e.nativeEvent.isComposing &&
          (e.preventDefault(), void send())
        }
      />
    </div>
  );
}

/** 表单: 字段横排换行, 动作按钮带上全部字段值; auto 为真时改一个字段就用第一个动作提交 (如间隔选择), 打字的字段停顿后才提交 (搜索框)。 */
export function ViewForm({ n }: { n: FormNode }) {
  return n.quick ? (
    <QuickForm n={n} />
  ) : n.sheet ? (
    <SheetForm n={n} />
  ) : (
    <FullForm n={n} />
  );
}

/** 弹层表单 (#2204): 收成一个按钮 (文字是 sheet), 点开在对话框里填, 提交成功后关上。 */
function SheetForm({ n }: { n: FormNode }) {
  const act = useContext(ActCtx);
  const accent = useContext(AccentCtx);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<FormValues>(() => formInit(n.fields));
  const [busy, setBusy] = useState(false);
  const send = async (a: (typeof n.actions)[number]) => {
    setBusy(true);
    try {
      if (await act(a, formOut(n.fields, v))) setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  const first = n.actions[0]!;
  return (
    <>
      <div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => (setV(formInit(n.fields)), setOpen(true))}
        >
          {n.sheet}
        </Button>
      </div>
      <KitOverlay
        open={open}
        onClose={() => setOpen(false)}
        size="md"
        title={n.sheet!.replace(/^[^\p{L}\p{N}]+/u, "")}
        action={{
          label: first.label,
          disabled: busy,
          onClick: () => void send(first),
        }}
      >
        <div className="flex flex-col gap-3" style={accentStyle(accent)}>
          {n.fields.map((f) => (
            <Field
              key={f.name}
              label={f.label}
              description={f.hint}
              className="w-full min-w-0 grid-cols-[minmax(0,1fr)]"
            >
              <Input1
                f={f}
                v={v[f.name] ?? ""}
                set={(x) => setV((o) => ({ ...o, [f.name]: x }))}
              />
            </Field>
          ))}
        </div>
      </KitOverlay>
    </>
  );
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
    const typed = VIEW_TYPED_FIELDS.includes(
      n.fields.find((f) => f.name === name)?.type ?? "",
    );
    if (typed) timer.current = setTimeout(send, VIEW_AUTO_DEBOUNCE_MS);
    else void act(n.actions[0]!, formOut(n.fields, next));
  };
  return (
    <KitForm
      fields={n.fields.map((f) => (
        // 多行文字占满一行, 列宽可以收窄 (Field 是 grid, 默认列按内容的固定宽度撑出表单; 组件库截图发现, #219)
        <Field
          key={f.name}
          label={f.label}
          description={f.hint}
          className={
            f.type === "textarea"
              ? "w-full min-w-0 grid-cols-[minmax(0,1fr)]"
              : "w-auto min-w-0"
          }
        >
          <Input1 f={f} v={v[f.name] ?? ""} set={(x) => set(f.name, x)} />
        </Field>
      ))}
      actions={
        !n.auto &&
        n.actions.map((a, i) => (
          <ActionButton
            key={`${a.call}-${i}`}
            a={a}
            form={() => formOut(n.fields, cur.current)}
          />
        ))
      }
    />
  );
}
