import {
  PATH_GITHUB_AVAILABLE,
  PATH_GITHUB_SYNC,
  PATH_GITHUB_TRACKED,
  type GithubAvailableResult,
  type GithubSyncResult,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@hx/ui/ui/dialog";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { useEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { api } from "../../../core/auth";
import { LOCALE } from "../../../core/constants";

const JSON_HEAD = { "content-type": "application/json" };

// 选择仓库 (对照安卓 GithubPickPage): 列出账号下的仓库 (按最近推送), 勾选要显示的, 保存后整体替换并同步一次
export function Picker({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [data, setData] = useState<GithubAvailableResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setData(null);
    setError(null);
    api<GithubAvailableResult>(PATH_GITHUB_AVAILABLE).then(
      (d) => (
        setData(d),
        setChosen(new Set(d.repos.filter((r) => r.tracked).map((r) => r.repo)))
      ),
      (e: Error) => setError(e.message),
    );
  }, [open]);
  const flip = (repo: string) =>
    setChosen((s) =>
      s.has(repo)
        ? new Set([...s].filter((x) => x !== repo))
        : new Set([...s, repo]),
    );
  const save = async () => {
    setBusy(true);
    try {
      await api(PATH_GITHUB_TRACKED, {
        method: "PUT",
        body: JSON.stringify({ repos: [...chosen] }),
        headers: JSON_HEAD,
      });
      const r = await api<GithubSyncResult>(PATH_GITHUB_SYNC, {
        method: "POST",
        body: "{}",
        headers: JSON_HEAD,
      });
      kitToast.success(
        r.ok
          ? `已同步 ${r.repos} 个仓库`
          : `已保存, 同步失败: ${r.error ?? ""}`,
      );
      onSaved();
      onClose();
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>选择仓库</DialogTitle>
          <DialogDescription>
            {data ? `${data.login} 的仓库, 按最近推送排序` : "读取账号下的仓库"}
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data && !error && <Skeleton className="h-64 w-full" />}
        {data && !data.repos.length && (
          <p className="text-sm text-muted-foreground">
            没有读到仓库, 检查服务端的 GITHUB_TOKEN 能否访问你的仓库。
          </p>
        )}
        <div className="-mx-2 flex max-h-[60vh] flex-col overflow-y-auto">
          {data?.repos.map((r) => (
            <label
              key={r.repo}
              className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/60"
            >
              <Checkbox
                checked={chosen.has(r.repo)}
                onCheckedChange={() => flip(r.repo)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {r.repo}
                  {r.private ? " (私有)" : ""}
                </span>
                {r.description && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {r.description}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {new Date(r.pushedAt).toLocaleDateString(LOCALE)}
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button disabled={busy || !data} onClick={() => void save()}>
            {busy ? "保存中" : `保存 (${chosen.size})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
