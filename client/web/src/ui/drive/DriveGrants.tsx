import type { DriveMode, UserPublic } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { listUsers } from "../../core/account";
import { dropGrant, listGrants, putGrant, type GrantRow } from "../../core/drive";

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

/**
 * 网盘授权 (#188, 只主人): 把网盘里的一个文件夹给某个成员, 只读或可写; 成员在 资源 → 网盘 里只看得到这个文件夹。
 * 分享链接, 清空回收站只给主人; 收回后已签出去的通行证最多 1 小时失效。
 */
export function DriveGrants({ here, onClose }: { here: string; onClose: () => void }) {
  const [users, setUsers] = useState<UserPublic[] | null>(null);
  const [grants, setGrants] = useState<GrantRow[]>([]);
  const [edit, setEdit] = useState<Record<string, { path: string; mode: DriveMode }>>({});
  const reload = () =>
    Promise.all([listUsers(), listGrants()]).then(([u, g]) => {
      setUsers(u.filter((x) => x.role !== "owner"));
      setGrants(g);
    }, err);
  useEffect(() => void reload(), []);
  const row = (id: string) => edit[id] ?? (grants.find((g) => g.user === id) ? { path: grants.find((g) => g.user === id)!.path, mode: grants.find((g) => g.user === id)!.mode } : { path: here, mode: "read" as DriveMode });
  const set = (id: string, v: Partial<{ path: string; mode: DriveMode }>) => setEdit((e) => ({ ...e, [id]: { ...row(id), ...v } }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>网盘授权</DialogTitle>
          <DialogDescription>给成员一个文件夹, 他在 资源 → 网盘 里只看得到这个文件夹。只读不能上传改动; 分享链接与清空回收站只有你能用。文件夹路径暂时只能用英文。</DialogDescription>
        </DialogHeader>
        {!users && <p className="text-sm text-muted-foreground">加载中</p>}
        {users?.length === 0 && <p className="text-sm text-muted-foreground">还没有成员。在 我的 → 账号 里邀请。</p>}
        <ul className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
          {users?.map((u) => {
            const g = grants.find((x) => x.user === u.id);
            const r = row(u.id);
            return (
              <li key={u.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium text-foreground">{u.display || u.name}</span>
                  <span className="text-xs text-muted-foreground">@{u.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{g ? `已授权 ${g.path} · ${g.mode === "write" ? "可写" : "只读"}` : "没有授权"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input size="sm" className="min-w-40 flex-1" value={r.path} onChange={(e) => set(u.id, { path: e.target.value })} placeholder="/share" />
                  <ToggleGroup type="single" variant="outline" size="sm" value={r.mode} onValueChange={(v) => v && set(u.id, { mode: v as DriveMode })}>
                    <ToggleGroupItem value="read">只读</ToggleGroupItem>
                    <ToggleGroupItem value="write">可写</ToggleGroupItem>
                  </ToggleGroup>
                  <Button
                    size="sm"
                    onClick={() =>
                      void putGrant(u.id, r.path, r.mode).then(() => {
                        toast.success(`已授权给 ${u.display || u.name}`);
                        void reload();
                      }, err)
                    }
                  >
                    {g ? "更新" : "授权"}
                  </Button>
                  {g && (
                    <Button size="icon-sm" variant="ghost" aria-label="收回" title="收回" onClick={() => void dropGrant(u.id).then(() => (toast.success("已收回"), void reload()), err)}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
