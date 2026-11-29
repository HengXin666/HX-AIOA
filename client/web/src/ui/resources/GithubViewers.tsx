import { PATH_GITHUB_VIEWERS, type UserPublic } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Label } from "@hx/ui/ui/label";
import { Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { listUsers } from "../../core/account";
import { api } from "../../core/auth";

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

/** GitHub 页给哪些成员看 (#188, 只主人): 数据与令牌都是主人的, 成员只读, 不能同步与选仓库。 */
export function GithubViewersButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOpen(true)} title="让成员也能看 GitHub 页">
        <Users />
        成员可见
      </Button>
      {open && <GithubViewers onClose={() => setOpen(false)} />}
    </>
  );
}

function GithubViewers({ onClose }: { onClose: () => void }) {
  const [users, setUsers] = useState<UserPublic[] | null>(null);
  const [on, setOn] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([listUsers(), api<{ users: string[] }>(PATH_GITHUB_VIEWERS)]).then(([u, v]) => {
      setUsers(u.filter((x) => x.role !== "owner"));
      setOn(new Set(v.users));
    }, err);
  }, []);
  const save = () => {
    setBusy(true);
    api(PATH_GITHUB_VIEWERS, { method: "PUT", body: JSON.stringify({ users: [...on] }) }).then(
      () => {
        toast.success("已保存");
        onClose();
      },
      (e: unknown) => {
        err(e);
        setBusy(false);
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>GitHub 页成员可见</DialogTitle>
          <DialogDescription>勾选的成员能在 资源 → GitHub 里看到你的仓库, 提交与 PR (只读)。用的是你的令牌, 他们不能同步, 不能改跟踪的仓库。</DialogDescription>
        </DialogHeader>
        {!users && <p className="text-sm text-muted-foreground">加载中</p>}
        {users?.length === 0 && <p className="text-sm text-muted-foreground">还没有成员。</p>}
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {users?.map((u) => (
            <li key={u.id}>
              <Label className="flex items-center gap-2 text-sm font-normal">
                <Checkbox checked={on.has(u.id)} onCheckedChange={(v) => setOn((s) => (v ? new Set([...s, u.id]) : new Set([...s].filter((x) => x !== u.id))))} />
                {u.display || u.name}
                <span className="text-xs text-muted-foreground">@{u.name}</span>
              </Label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button disabled={busy || !users} onClick={save}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
