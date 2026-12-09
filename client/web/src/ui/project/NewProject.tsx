import type { ProjectAccess, ProjectView } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { ItemGroup } from "@hx/ui/ui/item";
import { useEffect, useMemo, useState } from "react";
import { kitToast } from "../kit/feedback";
import { projects, useProjects } from "../../core/projects";
import { KitNotice } from "../kit";
import { ACCESS_CHOICES, cleanName, createHint, creatableWorkspaces, defaultWorkspace, type Choice } from "./admin-model";
import { createProject } from "./api";
import { errText, MenuRow } from "./parts";

// 新建项目弹层 (#348): 一个输入框, 工作区与可见性是菜单行, 一个主键; 工作区只列服务端说我能建的 (create 不是 no)
const DEFAULT_ACCESS: ProjectAccess = "workspace";

export function NewProject({ open, onOpenChange, workspace }: { open: boolean; onOpenChange: (open: boolean) => void; workspace?: string }) {
  const { view } = useProjects();
  const choices = useMemo<Choice<string>[]>(() => creatableWorkspaces(view).map((w) => ({ value: w.id, label: w.name, ...(w.create === "approval" ? { hint: "需审批" } : {}) })), [view]);
  const [name, setName] = useState("");
  const [ws, setWs] = useState("");
  const [access, setAccess] = useState<ProjectAccess>(DEFAULT_ACCESS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [waiting, setWaiting] = useState<ProjectView | null>(null);
  useEffect(() => {
    if (!open) return;
    setName("");
    setWs(defaultWorkspace(view, workspace)?.id ?? "");
    setAccess(DEFAULT_ACCESS);
    setErr("");
    setWaiting(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const picked = view.workspaces.find((w) => w.id === ws);
  const hint = createHint(picked);
  const value = cleanName(name);
  const submit = async () => {
    if (!value || !picked || busy) return;
    setBusy(true);
    setErr("");
    try {
      const p = await createProject(picked.id, value, access);
      if (p?.status === "pending") return setWaiting(p);
      if (p) projects.enter(p.id);
      kitToast.success(`已新建项目 ${value}`);
      onOpenChange(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建项目</DialogTitle>
          <DialogDescription>{waiting ? `${waiting.name} 已提交` : "建好后你是项目管理员"}</DialogDescription>
        </DialogHeader>
        {waiting ? (
          <KitNotice tone="warning">等 {picked?.name} 的管理员审批, 通过后别人才看得到; 在那之前只有你和管理员能看到它。</KitNotice>
        ) : choices.length ? (
          <>
            <Input autoFocus value={name} placeholder="项目名称" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} />
            <ItemGroup className="-mx-2">
              <MenuRow title="工作区" value={ws} choices={choices} onPick={setWs} />
              <MenuRow title="可见性" sub={ACCESS_CHOICES.find((c) => c.value === access)?.hint} value={access} choices={ACCESS_CHOICES} onPick={setAccess} />
            </ItemGroup>
            {hint && <KitNotice tone="warning">{hint}: 提交后项目先是待审批, 通过后才生效。</KitNotice>}
          </>
        ) : (
          <KitNotice tone="muted">你所在的工作区都不能新建项目。</KitNotice>
        )}
        {err && <p className="text-xs text-destructive">{err}</p>}
        <DialogFooter>
          {waiting ? (
            <Button size="sm" onClick={() => onOpenChange(false)}>
              好的
            </Button>
          ) : (
            <Button size="sm" disabled={!value || !picked || busy} onClick={() => void submit()}>
              {hint ? "提交审批" : "新建"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
