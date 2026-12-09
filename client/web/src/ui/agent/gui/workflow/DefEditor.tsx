import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CodeEditor } from "@hx/ui/ui/code-editor";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ArrowLeft, CircleCheck, FilePen, FileWarning, GitCompare, LoaderCircle, Save, Trash2 } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { addStep, addTrigger, CHECK_DEBOUNCE_MS, editable, newDefText, type WfCheck, type WfSave, type WfSource } from "../../../../agentgui/workflow-edit";
import { DefPreview } from "./DefPreview";
import { WF_DIR_HINT } from "./WorkflowParts";
import { KitError } from "../../../kit";

type Call = <T>(m: string, p?: object) => Promise<T>;
const EDITOR_MIN_LINES = 18;
const EDITOR_MAX_LINES = 36;

/**
 * 工作流定义编辑器 (t3code 的定义编辑器, 先做表单 + 预览): 左边 JSON 原文 (高亮, 写错的行标底色),
 * 右边预览与表单按钮; 每次改完停一会儿交给探针校验 (和运行时同一套规则), 写对了才能保存。
 */
export function DefEditor({ file, call, onSaved, onDeleted, onClose }: { file?: string; call: Call; onSaved: (file: string) => void; onDeleted: () => void; onClose: () => void }) {
  const isNew = !file;
  const [base, setBase] = useState<string | null>(isNew ? "" : null);
  const [path, setPath] = useState(file ? `${WF_DIR_HINT.split("*")[0]}${file}` : "");
  const [text, setText] = useState(isNew ? newDefText() : "");
  const [loadErr, setLoadErr] = useState("");
  const [res, setRes] = useState<WfCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [diff, setDiff] = useState(false);
  // 写错时预览停在上一次写对的样子, 不闪成空的
  const [good, setGood] = useState<WfCheck["def"]>();
  const seq = useRef(0);

  const load = () => {
    if (!file) return;
    setLoadErr("");
    call<WfSource>("workflow/source", { file }).then(
      (r) => (setBase(r.text), setText(r.text), setPath(r.file)),
      (e: Error) => setLoadErr(e.message),
    );
  };
  useEffect(load, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  // 停手 CHECK_DEBOUNCE_MS 后校验; 只认最后一次的结果
  useEffect(() => {
    if (base === null) return;
    const n = ++seq.current;
    setChecking(true);
    const t = setTimeout(() => {
      call<WfCheck>("workflow/check", { text, file }).then(
        (r) => n === seq.current && (setRes(r), r.def && setGood(r.def)),
        (e: Error) => n === seq.current && setRes({ problems: [{ message: e.message }] }),
      ).finally(() => n === seq.current && setChecking(false));
    }, CHECK_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text, base, file, call]);

  const dirty = base !== null && text !== base;
  const problems = res?.problems ?? [];
  const lines = useMemo(() => problems.flatMap((p) => (p.line ? [p.line] : [])), [problems]);
  const canSave = (dirty || isNew) && !checking && !saving && Boolean(res?.def) && problems.length === 0;
  const canForm = editable(text);

  const save = async () => {
    setSaving(true);
    try {
      const r = await call<WfSave>("workflow/save", { text, ...(file ? { file, base } : {}) });
      if (!r.saved || !r.file) return void (setRes(r), toast.error("没存: 定义还有问题"));
      toast.success(`已保存 ${r.file}`);
      setBase(text);
      onSaved(r.file);
    } catch (e) {
      toast.error(`保存失败: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    await call("workflow/delete", { file, base });
    toast.success(`已删除 ${path}`);
    onDeleted();
  };
  const form = (next: string | null) => next !== null && setText(next);

  if (loadErr) return <KitError size="page" title="打不开这个定义" reason={loadErr} onRetry={load} />;
  if (base === null) return <EditorSkeleton />;
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-4">
      <header className="flex flex-wrap items-center gap-2">
        <Button size="icon-sm" variant="ghost" aria-label="返回" onClick={onClose}>
          <ArrowLeft />
        </Button>
        <FilePen className="size-4 text-primary" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            {isNew ? "新建工作流" : "编辑工作流"}
            <AnimatePresence>{dirty && !isNew && <m.span initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}><Badge variant="outline">没保存</Badge></m.span>}</AnimatePresence>
          </h3>
          <span className="truncate font-mono text-xs text-muted-foreground">{isNew ? `保存到 ${WF_DIR_HINT.replace("*", res?.def?.name ?? "<name>")}` : path}</span>
        </div>
        {!isNew && (
          <Button size="xs" variant={diff ? "secondary" : "ghost"} aria-pressed={diff} disabled={!dirty} onClick={() => setDiff((v) => !v)}>
            <GitCompare />
            看改动
          </Button>
        )}
        {!isNew && (
          <ConfirmDialog
            trigger={
              <Button size="xs" variant="ghost" className="text-destructive hover:text-destructive">
                <Trash2 />
                删除
              </Button>
            }
            tone="destructive"
            title={`删除 ${path}?`}
            description="只删项目里的这个定义文件, 跑过的运行记录还在。"
            confirmLabel="删除"
            onConfirm={remove}
          />
        )}
        <Button size="sm" disabled={!canSave} onClick={() => void save()}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Save />}
          {saving ? "正在保存…" : "保存"}
        </Button>
      </header>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-2">
          {diff && dirty ? (
            <CodeEditor readOnly original={base} value={text} language="json" diff="inline" maxLines={EDITOR_MAX_LINES} aria-label="和保存的版本对比" />
          ) : (
            <CodeEditor value={text} onValueChange={setText} language="json" minLines={EDITOR_MIN_LINES} maxLines={EDITOR_MAX_LINES} highlightLines={lines} aria-label="工作流定义 JSON" spellCheck={false} />
          )}
          <CheckLine checking={checking} problems={problems} ok={Boolean(res?.def) && problems.length === 0} />
        </div>
        <DefPreview def={res?.def ?? good} stale={!res?.def && Boolean(good)} canForm={canForm} onAddStep={(k) => form(addStep(text, k))} onAddTrigger={(k) => form(addTrigger(text, k))} />
      </div>
    </div>
  );
}

/** 校验结果: 校验中 / 写对了 / 第几行什么问题 (颜色 + 图标 + 文字) */
function CheckLine({ checking, problems, ok }: { checking: boolean; problems: WfCheck["problems"]; ok: boolean }) {
  if (checking) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
        <LoaderCircle className="size-3.5 animate-spin" />
        正在校验…
      </p>
    );
  }
  if (ok) {
    return (
      <m.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-1.5 text-xs text-success" role="status">
        <CircleCheck className="size-3.5" />
        写对了, 可以保存
      </m.p>
    );
  }
  if (!problems.length) return null;
  return (
    <m.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="overflow-hidden rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs" role="alert">
      <p className="mb-1 flex items-center gap-1 font-medium text-warning">
        <FileWarning className="size-3.5" />
        {problems.length} 处问题, 改好才能保存
      </p>
      <ul className="flex flex-col gap-0.5">
        {problems.map((p, i) => (
          <li key={i} className="flex min-w-0 gap-1.5">
            {p.line ? <span className="num shrink-0 font-mono text-muted-foreground">第 {p.line} 行</span> : null}
            <span className="min-w-0 break-words">{p.message}</span>
          </li>
        ))}
      </ul>
    </m.div>
  );
}

function EditorSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-4" aria-label="正在读取定义">
      <Skeleton className="h-7 w-1/3" />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <Skeleton className="h-96" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}
