import { Checkbox } from "@hx/ui/ui/checkbox";
import { GitBranchPlus } from "lucide-react";
import type { Worktree } from "../../../agentgui/types";

// worktree 模式的小件: 左栏会话行的徽标 (照 t3code ProjectEnvironmentBadge), 删除会话时顺带删 worktree 的选项
export type WtDelete = { remove: boolean; force: boolean };
export const WT_DELETE: WtDelete = { remove: true, force: false };
const live = (w?: Worktree): w is Worktree => !!w && !w.removed;

export function WorktreeBadge({ wt }: { wt?: Worktree }) {
  if (!live(wt)) return null;
  return (
    <span role="img" aria-label={`worktree: ${wt.branch}`} title={`worktree: ${wt.branch} (从 ${wt.base} 拉出)\n${wt.path}`} className="shrink-0 text-muted-foreground">
      <GitBranchPlus className="size-3" />
    </span>
  );
}

/** 删会话对话框里的说明; 会话在 worktree 里时加两个勾选 */
export function DeleteNote({ name, wt, opt, onOpt }: { name: string; wt?: Worktree; opt: WtDelete; onOpt: (o: WtDelete) => void }) {
  const head = `"${name}" 的记录会从主机上删掉, 不能恢复。`;
  if (!live(wt)) return <>{head}</>;
  const row = "flex items-center gap-2 text-foreground";
  return (
    <span className="flex flex-col gap-2">
      <span>{head}</span>
      <label className={row}>
        <Checkbox checked={opt.remove} onCheckedChange={(v) => onOpt({ remove: v === true, force: v === true && opt.force })} />
        同时删掉 worktree 目录与分支 {wt.branch} (没合并的分支保留)
      </label>
      {opt.remove && (
        <label className={row}>
          <Checkbox checked={opt.force} onCheckedChange={(v) => onOpt({ ...opt, force: v === true })} />
          里面没提交的改动也一起丢掉
        </label>
      )}
    </span>
  );
}

/** session/delete 的 worktree 参数 */
export function deleteParam(wt: Worktree | undefined, opt: WtDelete): Record<string, unknown> {
  return live(wt) && opt.remove ? { worktree: { force: opt.force, deleteBranch: true } } : {};
}
