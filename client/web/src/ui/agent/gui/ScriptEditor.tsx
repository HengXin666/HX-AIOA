import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { guessIcon, newScriptId, type Script, type Scripts } from "../../../agentgui/scripts";
import { ScriptGlyph } from "./ScriptsControl";

const NAME_MAX = 40;
const PKG_SHOWN = 12;

// 照 t3code projectScriptEditor: 项目脚本列表, 每行 名字 + 命令 + "worktree 建好后自动跑"; 可从 package.json 一键加
export function ScriptEditor({ open, onOpenChange, data, onSave }: { open: boolean; onOpenChange: (v: boolean) => void; data: Scripts | null; onSave: (s: Script[]) => Promise<void> }) {
  const [rows, setRows] = useState<Script[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setRows(data?.scripts.length ? data.scripts : [{ id: newScriptId(), name: "", cmd: "", icon: "play" }]);
      setErr("");
    }
  }, [open, data]);
  const put = (i: number, p: Partial<Script>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const add = (name = "", cmd = "") => setRows((r) => [...r.filter((x) => x.name || x.cmd), { id: newScriptId(), name, cmd, icon: guessIcon(name, cmd) }]);
  const have = new Set(rows.map((r) => r.cmd));
  const pkg = (data?.pkg ?? []).filter((p) => !have.has(p.cmd)).slice(0, PKG_SHOWN);
  const save = async () => {
    const list = rows.filter((r) => r.name.trim() || r.cmd.trim()).map((r) => ({ ...r, name: r.name.trim() || r.cmd.trim().slice(0, NAME_MAX), cmd: r.cmd.trim(), icon: guessIcon(r.name, r.cmd) }));
    setBusy(true);
    try {
      await onSave(list);
      onOpenChange(false);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>项目脚本</DialogTitle>
          <DialogDescription className="truncate" title={data?.project}>
            在会话的终端里运行。存在主机上, 同一项目的会话 (含 worktree) 共用 · {data?.project}
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto">
          {rows.map((r, i) => (
            <div key={r.id} className="flex flex-col gap-1.5 rounded-lg border p-2" data-script-row>
              <div className="flex items-center gap-2">
                <ScriptGlyph icon={guessIcon(r.name, r.cmd)} className="size-4 shrink-0 text-muted-foreground" />
                <Input aria-label="脚本名" placeholder="名字, 如 测试" value={r.name} maxLength={NAME_MAX} onChange={(e) => put(i, { name: e.target.value })} className="h-8 w-40" />
                <Input aria-label="命令" placeholder="命令, 如 npm test" value={r.cmd} onChange={(e) => put(i, { cmd: e.target.value })} className="h-8 flex-1 font-mono text-xs" />
                <Button size="icon-sm" variant="ghost" aria-label="删掉这个脚本" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </div>
              <label className="flex items-center gap-2 pl-6 text-xs text-muted-foreground">
                <Checkbox checked={!!r.setup} onCheckedChange={(v) => put(i, { setup: v === true || undefined })} />
                新建 worktree 会话后自动跑 (装依赖这类 setup)
              </label>
            </div>
          ))}
          <Button variant="ghost" size="sm" className="self-start" onClick={() => add()}>
            <Plus />
            加一个
          </Button>
          {pkg.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 border-t pt-2">
              <span className="mr-1 text-xs text-muted-foreground">package.json:</span>
              {pkg.map((p) => (
                <Button key={p.cmd} size="xs" variant="outline" onClick={() => add(p.name, p.cmd)} title={p.cmd}>
                  <Plus />
                  {p.name}
                </Button>
              ))}
            </div>
          )}
        </div>
        {err && (
          <p role="alert" className="text-sm text-destructive">
            {err}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
