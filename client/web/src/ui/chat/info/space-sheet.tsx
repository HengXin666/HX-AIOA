import { FILE_KIND_LABEL, FILE_REASON_MAX, FILE_TEXT_MAX, type FileLevel, type FileRevision } from "@hx-aioa/protocol";
import { Markdown } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { History, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { deleteFile, loadHistory, loadRaw, putFile, type SpaceTree } from "../../../core/space";
import { shortTime } from "../../ChatList";
import { KitError, KitLoading, KitOverlay, KitQuiet, KitRow, KitRowGroup, KitSegment, kitToast } from "../../kit";
import { sizeText } from "../../MessageParts";
import { levelName, NEW_HINT, NEW_KINDS, newFilePath, newFileText, rowEditable, rowsOf, shadowText, SPACE_TAB_LABEL, textBytes, type NewKind, type SpaceMode, type SpaceRow, type SpaceTab } from "./space-model";

// 作用域文件的弹层 (#2263): 预览 (Markdown), 编辑 (写理由), 修订历史, 删除确认, 新建; 一个抽屉里切模式, 不跳页, 不叠第二层
type At = { level: FileLevel; path: string };
const REASON_HINT = "写一句为什么改, 记进修订历史";
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function useBody(channel: string, row: SpaceRow) {
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sha = row.entry?.sha;
  const load = () => {
    setErr(null);
    void loadRaw(channel, row.level, row.path, sha)
      .then(setText)
      .catch((e: Error) => setErr(e.message));
  };
  useEffect(load, [channel, row.level, row.path, sha]); // eslint-disable-line react-hooks/exhaustive-deps
  return { text, err, load };
}

function Reason({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <Input value={value} maxLength={FILE_REASON_MAX} onChange={(e) => onChange(e.target.value)} placeholder={REASON_HINT} aria-label="改动理由" />;
}

function HistoryList({ channel, at }: { channel: string; at: At }) {
  const [list, setList] = useState<FileRevision[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    void loadHistory(channel, at.level, at.path)
      .then((r) => setList(r.history))
      .catch((e: Error) => setErr(e.message));
  };
  useEffect(load, [channel, at.level, at.path]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <KitError title="读不到修订历史" reason={err} onRetry={load} />;
  if (!list) return <KitLoading rows={4} />;
  if (!list.length) return <KitQuiet icon={<History />}>这一层的这个文件还没有修订</KitQuiet>;
  return (
    <KitRowGroup empty={false}>
      {list.map((r) => (
        <KitRow key={r.rev} size="sm" lines={1} title={r.reason || "(没写理由)"} sub={`第 ${r.rev} 版 · ${r.by.name} · ${r.deleted ? "删除" : sizeText(r.size)} · ${shortTime(r.at)}`} tone={r.deleted ? "danger" : undefined} />
      ))}
    </KitRowGroup>
  );
}

/** 打开的一个文件: 预览 / 编辑 / 历史 / 删除 四个模式, 模式记在地址。 */
export function FileSheet({
  channel,
  tree,
  at,
  mode,
  writable,
  onMode,
  onClose,
  onTree,
}: {
  channel: string;
  tree: SpaceTree;
  at: At;
  mode: SpaceMode | null;
  writable: FileLevel[];
  onMode: (m: SpaceMode | null) => void;
  onClose: () => void;
  onTree: (t: SpaceTree) => void;
}) {
  const row = rowsOf(tree.files, at.level).find((r) => r.path === at.path);
  if (!row) {
    return (
      <KitOverlay open onClose={onClose} kind="drawer" size="lg" title={at.path}>
        <KitQuiet>{`${levelName(at.level)}没有这个文件, 可能刚被删掉`}</KitQuiet>
      </KitOverlay>
    );
  }
  return <Opened channel={channel} row={row} mode={mode} editable={rowEditable(row, writable)} onMode={onMode} onClose={onClose} onTree={onTree} />;
}

function Opened({ channel, row, mode, editable, onMode, onClose, onTree }: { channel: string; row: SpaceRow; mode: SpaceMode | null; editable: boolean; onMode: (m: SpaceMode | null) => void; onClose: () => void; onTree: (t: SpaceTree) => void }) {
  const body = useBody(channel, row);
  const [draft, setDraft] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const m = mode === "edit" || mode === "delete" ? (editable ? mode : null) : mode === "history" ? "history" : null;
  useEffect(() => (setReason(""), setFail(null), setDraft(null)), [m]);
  const text = draft ?? body.text ?? "";
  const big = textBytes(text) > FILE_TEXT_MAX;
  const e = row.entry;
  const desc = [levelName(row.level), FILE_KIND_LABEL[row.kind], e && `v${e.rev} · ${sizeText(e.size)} · ${e.by.name} · ${shortTime(e.at)}`, shadowText(row)].filter(Boolean).join(" · ");
  const run = (p: Promise<SpaceTree>, ok: string, after: () => void) => {
    setBusy(true);
    setFail(null);
    void p
      .then((t) => (onTree(t), kitToast.success(ok), after()))
      .catch((x) => setFail(errOf(x)))
      .finally(() => setBusy(false));
  };
  const save = () =>
    run(
      putFile(channel, {
        level: row.level,
        path: row.path,
        text,
        reason: reason.trim(),
      }).then((r) => (r.reply.changed ? r.tree : Promise.reject(new Error("没有变化, 没写新版")))),
      "已存新版, 群里的 Agent 下次收活同步",
      () => onMode(null),
    );
  const drop = () => run(deleteFile(channel, row.level, row.path, reason.trim()), "已删除, Agent 下次同步时本地也删掉", onClose);
  const back = (
    <Button type="button" variant="ghost" onClick={() => onMode(null)} disabled={busy}>
      取消
    </Button>
  );
  const foot =
    m === "edit" ? (
      <>
        {back}
        <Button type="button" disabled={busy || big || !reason.trim() || body.text === null} onClick={save} data-space-save="1">
          {busy ? "正在保存" : "保存新版"}
        </Button>
      </>
    ) : m === "delete" ? (
      <>
        {back}
        <Button type="button" variant="destructive" disabled={busy || !reason.trim()} onClick={drop}>
          删除
        </Button>
      </>
    ) : (
      <>
        <Button type="button" variant="ghost" onClick={() => onMode(m === "history" ? null : "history")}>
          <History /> {m === "history" ? "看正文" : "历史"}
        </Button>
        {editable && (
          <Button type="button" variant="ghost" onClick={() => onMode("delete")}>
            <Trash2 /> 删除
          </Button>
        )}
        {editable && (
          <Button type="button" onClick={() => onMode("edit")} data-space-edit="1">
            <Pencil /> 编辑
          </Button>
        )}
      </>
    );
  const title = m === "delete" ? `删除 "${row.path}"?` : row.path;
  return (
    <KitOverlay open onClose={onClose} kind="drawer" size="lg" title={title} description={m === "delete" ? `删掉${levelName(row.level)}这一份; 近层没有同名时远层那份重新生效, 修订历史里还留着` : desc} footer={foot} testId="space-sheet">
      {m === "history" ? (
        <HistoryList channel={channel} at={row} />
      ) : body.err ? (
        <KitError title="读不到正文" reason={body.err} onRetry={body.load} />
      ) : body.text === null ? (
        <KitLoading rows={6} />
      ) : m === "edit" ? (
        <div className="flex flex-col gap-2" data-space-editor="1">
          <Textarea value={text} onChange={(ev) => setDraft(ev.target.value)} rows={18} aria-label={`${levelName(row.level)} ${row.path}`} className="font-mono text-xs" />
          <p className="text-xs text-muted-foreground tabular-nums">{big ? `超过上限 ${sizeText(FILE_TEXT_MAX)}, 拆成几份再存` : `${sizeText(textBytes(text))} · 纯 Markdown`}</p>
          <Reason value={reason} onChange={setReason} />
        </div>
      ) : m === "delete" ? (
        <Reason value={reason} onChange={setReason} />
      ) : body.text.trim() ? (
        <div className="min-w-0" data-space-preview="1">
          <Markdown size="sm">{body.text}</Markdown>
        </div>
      ) : (
        <KitQuiet>这个文件是空的</KitQuiet>
      )}
      {fail && <KitError title="没存上" reason={fail} />}
    </KitOverlay>
  );
}

/** 新建: 选层 (只列我能写的), 选种类, 起名; 路径照契约 normFilePath 归一。 */
export function NewFileSheet({ channel, tree, writable, tab, onClose, onDone }: { channel: string; tree: SpaceTree; writable: FileLevel[]; tab: SpaceTab; onClose: () => void; onDone: (t: SpaceTree, at: At) => void }) {
  const [level, setLevel] = useState<FileLevel | null>(tab !== "all" && writable.includes(tab) ? tab : writable.includes("room") ? "room" : (writable[0] ?? null));
  const [kind, setKind] = useState<NewKind>("memory");
  const [name, setName] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const path = newFilePath(kind, name);
  const body = text ?? (path ? newFileText(kind, path) : "");
  const taken = !!path && !!level && rowsOf(tree.files, level).some((r) => r.path === path);
  const ok = !!level && !!path && !taken && !busy && textBytes(body) <= FILE_TEXT_MAX;
  const submit = () => {
    if (!ok) return;
    setBusy(true);
    setFail(null);
    void putFile(channel, { level, path, text: body, reason: `新建 ${path}` })
      .then((r) => (kitToast.success(`已建 ${path}`), onDone(r.tree, { level, path })))
      .catch((e) => setFail(errOf(e)))
      .finally(() => setBusy(false));
  };
  const hint = !name.trim() ? NEW_HINT[kind] : !path ? "名字只能用中英文, 数字与 . _ -" : taken ? `${levelName(level!)}已有 ${path}, 去打开它改` : `→ ${path}`;
  return (
    <KitOverlay open onClose={onClose} title="新建作用域文件" description="群里的 Agent 下次收活时自动同步到本地" action={{ label: busy ? "正在新建" : "新建", disabled: !ok }} onSubmit={submit} testId="space-new">
      <KitSegment label="放哪一层" options={writable.map((l) => ({ value: l, label: SPACE_TAB_LABEL[l] }))} value={level} onChange={setLevel} />
      <KitSegment
        label="种类"
        options={NEW_KINDS.map((k) => ({
          value: k,
          label: FILE_KIND_LABEL[k],
        }))}
        value={kind}
        onChange={(k) => (setKind(k), setText(null))}
      />
      <Input value={name} onChange={(e) => (setName(e.target.value), setText(null))} placeholder={kind === "skill" ? "skill 名, 如 review" : "名字, 如 交接"} aria-label="文件名" autoFocus />
      <p className={`text-xs tabular-nums ${path && !taken ? "text-muted-foreground" : "text-sem-warning"}`}>{hint}</p>
      <Textarea value={body} onChange={(e) => setText(e.target.value)} rows={8} aria-label="正文" className="font-mono text-xs" disabled={!path} />
      {fail && <KitError title="没建成" reason={fail} />}
    </KitOverlay>
  );
}
