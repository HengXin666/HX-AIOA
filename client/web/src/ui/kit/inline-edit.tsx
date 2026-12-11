import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";
import { kitToast } from "./feedback";
import { SAVE_FAILED } from "./feedback-const";
import { errText, inlineCommit, NAME_MAX } from "./inline-edit-model";
import { KitOverlay } from "./overlay";

// 就地编辑 (#535, docs/design/ui-spec/patterns/inline-edit.md): 点名字就地变成输入框, Enter (多行是 Ctrl/⌘+Enter) / 失焦保存, Esc 取消; 保存失败留在框里报原因
type Props = {
  value: string;
  /** 抛错 = 保存失败, 留在编辑里显示原因 */
  onSave: (v: string) => unknown;
  /** 受控: 菜单 "重命名" / F2 打开; 不给就自己管 */
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
  /** 怎么进入编辑: 点一下 (默认), 双击 (行本身点了要跳转时), 只由外面打开 */
  open?: "click" | "dblclick" | "none";
  validate?: (v: string) => string | null | undefined;
  /** 多行 (群公告这类): Enter 换行, Ctrl/⌘+Enter 保存 */
  multiline?: boolean;
  /** 清空也算保存 (默认清空 = 取消) */
  allowEmpty?: boolean;
  maxLength?: number;
  placeholder?: string;
  label?: string;
  disabled?: boolean;
  className?: string;
  /** 显示态的内容, 默认就是 value */
  children?: ReactNode;
  /** 乐观保存 (#549): 先显示新值, 失败退回旧值并 toast 原因 + "重试", 不留在框里 */
  optimistic?: boolean;
};

// 输入框可能在链接行或树行里: 点击不冒泡, 也不触发外层链接跳转
const stop = (e: SyntheticEvent) => e.stopPropagation();
const hold = (e: SyntheticEvent) => (e.preventDefault(), e.stopPropagation());

export function KitInlineEdit({ value: saved, onSave: save, editing, onEditingChange, open = "click", validate, multiline, allowEmpty, maxLength = NAME_MAX, placeholder, label = "名称", disabled, className = "", children, optimistic }: Props) {
  const [own, setOwn] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [saved]);
  const value = pending ?? saved;
  const submit = (v: string) => {
    setPending(v);
    Promise.resolve()
      .then(() => save(v))
      .catch((e) => (setPending(null), kitToast.error(`${SAVE_FAILED}: ${errText(e)}`, { retry: () => submit(v) })));
  };
  const onSave = optimistic ? submit : save;
  const on = (editing ?? own) && !disabled;
  const set = (b: boolean) => (editing === undefined ? setOwn(b) : onEditingChange?.(b));
  if (!on) {
    const enter = () => !disabled && set(true);
    const act = disabled || open === "none" ? {} : open === "click" ? { onClick: enter } : { onDoubleClick: enter };
    return (
      <span {...act} title={disabled || open === "none" ? undefined : `点击修改${label}`} className={`min-w-0 ${multiline ? "break-words whitespace-pre-wrap" : "truncate"} ${disabled || open === "none" ? "" : "-mx-1 cursor-text rounded px-1 hover:bg-sem-muted"} ${className}`}>
        {children ?? (value || <span className="text-sem-text-muted">{placeholder}</span>)}
      </span>
    );
  }
  return <InlineInput value={value} onSave={onSave} close={() => set(false)} validate={validate} multiline={multiline} allowEmpty={allowEmpty} maxLength={maxLength} placeholder={placeholder} label={label} className={className} />;
}

type InputProps = Pick<Props, "value" | "onSave" | "validate" | "multiline" | "allowEmpty" | "placeholder"> & { close: () => void; maxLength: number; label: string; className: string };

function InlineInput({ value, onSave, close, validate, multiline, allowEmpty, maxLength, placeholder, label, className }: InputProps) {
  const [draft, setDraft] = useState(value);
  const [err, setErr] = useState("");
  const busy = useRef(false);
  const done = useRef(false);
  const commit = async (x: string | null) => {
    if (done.current || busy.current) return;
    const c = x === null ? ({ kind: "cancel" } as const) : inlineCommit(x, value, validate, allowEmpty);
    if (c.kind === "error") return setErr(c.text);
    if (c.kind === "cancel") return (done.current = true), close();
    busy.current = true;
    try {
      await onSave(c.value);
      done.current = true;
      close();
    } catch (e) {
      setErr(errText(e));
    } finally {
      busy.current = false;
    }
  };
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") void commit(null);
    if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) (e.preventDefault(), void commit(draft));
  };
  return (
    <span className={`relative min-w-0 ${multiline ? "flex w-full" : "inline-flex flex-1"} ${className}`} onClick={hold} onDoubleClick={stop} onMouseDown={stop} onPointerDown={stop}>
      {multiline ? (
        <Textarea autoFocus rows={6} aria-label={label} aria-invalid={Boolean(err)} value={draft} maxLength={maxLength} placeholder={placeholder} onChange={(e) => (setDraft(e.target.value), setErr(""))} onBlur={() => void commit(err ? null : draft)} onKeyDown={keys} className="min-w-0 text-sm" />
      ) : (
        <Input autoFocus size="sm" aria-label={label} aria-invalid={Boolean(err)} value={draft} maxLength={maxLength} placeholder={placeholder} onFocus={(e) => e.currentTarget.select()} onChange={(e) => (setDraft(e.target.value), setErr(""))} onBlur={() => void commit(err ? null : draft)} onKeyDown={keys} className="h-7 min-w-0 px-1.5 py-0 text-sm" />
      )}
      {err && <span className="absolute top-full left-0 z-10 mt-0.5 rounded bg-sem-popover px-1.5 py-0.5 text-xs whitespace-nowrap text-sem-danger">{err}</span>}
    </span>
  );
}

/** 新建时取名 (还没有名字可点): 同一套提交规则, 一个输入框一个主键, 失败留在框里。改名不用它, 用 KitInlineEdit。 */
export function KitNameDialog({ open, onClose, title, description, placeholder, confirm = "确定", validate, maxLength = NAME_MAX, onSubmit }: { open: boolean; onClose: () => void; title: string; description?: string; placeholder?: string; confirm?: string; validate?: Props["validate"]; maxLength?: number; onSubmit: (name: string) => unknown }) {
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) (setDraft(""), setErr(""));
  }, [open]);
  const c = inlineCommit(draft, "", validate);
  const submit = async () => {
    if (busy) return;
    if (c.kind !== "save") return c.kind === "error" && setErr(c.text);
    setBusy(true);
    try {
      await onSubmit(c.value);
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitOverlay open={open} onClose={onClose} title={title} description={description} size="sm" action={{ label: confirm, disabled: busy || c.kind === "cancel", onClick: () => void submit() }}>
      <Input autoFocus value={draft} maxLength={maxLength} placeholder={placeholder} aria-invalid={Boolean(err)} onChange={(e) => (setDraft(e.target.value), setErr(""))} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void submit()} />
      {err && <p className="text-xs text-sem-danger">{err}</p>}
    </KitOverlay>
  );
}
