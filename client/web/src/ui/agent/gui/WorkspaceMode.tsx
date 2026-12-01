import { ComposerSelect } from "@hx/ui/agent";
import { GitBranch, GitBranchPlus, Laptop } from "lucide-react";
import { useEffect, useState } from "react";
import type { HostConn } from "../../../agentgui/conn";
import { useGui } from "./ctx";

// 新会话的运行位置 (照 t3code BranchToolbarEnvModeSelector): 本地 (就在项目目录) / 新 worktree (从基分支拉新分支, 改动不碰主工作区)
export type Workspace = { mode: "local" | "worktree"; base?: string };
export const LOCAL: Workspace = { mode: "local" };
type Bases = { repo: string; current?: string; branches: { name: string; remote: boolean }[] };
const BASES_MAX = 30;
const TXT_LOCAL = "本地";
const TXT_WORKTREE = "新 worktree";

/** 输入框下方: 运行位置, 选了 worktree 再给基分支; mod+shift+x 在两者间切换 */
export function WorkspaceMode({ conn, cwd, ready, supported, value, onChange }: { conn: HostConn; cwd: string; ready: boolean; supported: boolean; value: Workspace; onChange: (w: Workspace) => void }) {
  const { cmd } = useGui();
  const [bases, setBases] = useState<Bases | null>(null);
  const [err, setErr] = useState("");
  const wt = value.mode === "worktree";

  useEffect(() => cmd.on((c) => c === "composer.workspace" && supported && onChange(wt ? LOCAL : { mode: "worktree" })), [cmd, wt, supported, onChange]);
  // 目录换了重读基分支; 不是 git 仓库就退回本地并说原因
  useEffect(() => {
    if (!wt || !ready || !cwd) return;
    let live = true;
    setErr("");
    conn
      .hx<Bases>("worktree/bases", { cwd })
      .then((r) => live && setBases(r))
      .catch((e: Error) => {
        if (!live) return;
        setBases(null);
        setErr(e.message);
      });
    return () => {
      live = false;
    };
  }, [wt, ready, cwd, conn]);

  if (!supported) return null;
  const modes = [
    { value: "local", label: TXT_LOCAL, description: "就在项目目录里改", icon: <Laptop /> },
    { value: "worktree", label: TXT_WORKTREE, description: "从基分支拉新分支, 在单独的目录里改, 不碰主工作区", icon: <GitBranchPlus /> },
  ];
  const cur = value.base || bases?.current || "";
  const branchOpts = (bases?.branches ?? [])
    .slice()
    .sort((a, b) => Number(a.remote) - Number(b.remote))
    .slice(0, BASES_MAX)
    .map((b) => ({ value: b.name, label: b.name, description: b.name === bases?.current ? "当前分支" : b.remote ? "远端分支 (先 fetch)" : undefined, icon: <GitBranch /> }));
  return (
    <>
      <ComposerSelect label="运行位置" options={modes} value={value.mode} onValueChange={(v) => onChange(v === "worktree" ? { mode: "worktree" } : LOCAL)} side="top" disabled={!ready} />
      {wt && bases && branchOpts.length > 0 && <ComposerSelect label="基分支" options={branchOpts} value={cur} onValueChange={(v) => onChange({ mode: "worktree", base: v })} side="top" />}
      {wt && err && (
        <span role="alert" className="px-1.5 text-xs text-destructive">
          {err}
        </span>
      )}
    </>
  );
}

/** session/create 的 worktree 参数; 本地返回 undefined */
export function worktreeParam(w: Workspace): Record<string, unknown> | undefined {
  if (w.mode !== "worktree") return undefined;
  return w.base ? { base: w.base, fetch: w.base.includes("/") } : {};
}
