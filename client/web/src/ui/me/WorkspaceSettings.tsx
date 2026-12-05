import type { CreateProjectMode, ProjectView, WorkspaceView } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { ArrowLeft, Building2, ClipboardCheck, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { nav } from "../../app/router";
import { useProjects } from "../../core/projects";
import { KitNotice, KitQuiet } from "../kit";
import { ACCESS_CHOICES, CREATE_MODE_MENU, createModeEditable, createModeLabel, labelOf, pendingProjects, WORKSPACE_ROLES } from "../project/admin-model";
import { approveProject, deleteWorkspace, patchWorkspace, putWorkspaceMember, rejectProject, removeWorkspaceMember, workspaceMembers } from "../project/api";
import { usePeopleIndex } from "../project/names";
import { errText, MenuRow, MoreMenu, NameDialog, PageError, SettingRow, SettingsGroup } from "../project/parts";
import { MemberGroup, type MemberApi } from "../project/ProjectMembers";

// 工作区设置 (#348): 名称 (主人), 谁能新建项目 (新手村不给改), 成员, 待审批项目 (通过 / 驳回), 底部删除工作区 (主人); 入口只看 WorkspaceView.manage
const NOVICE_NOTE = "新手村谁都不能新建项目, 不能改";

export default function WorkspaceSettings({ id, owner }: { id: string; owner: boolean }) {
  const { view, loaded } = useProjects();
  const ws = view.workspaces.find((w) => w.id === id);
  const back = (
    <Button size="sm" variant="ghost" className="self-start" onClick={() => nav("me", "workspaces")}>
      <ArrowLeft />
      工作区
    </Button>
  );
  if (!ws) return <>{back}<KitQuiet icon={<Building2 />}>{loaded ? "工作区不存在" : "加载中"}</KitQuiet></>;
  if (!ws.manage) return <>{back}<KitNotice tone="muted">只有工作区管理员能改设置</KitNotice></>;
  return (
    <>
      {back}
      <Settings key={ws.id} ws={ws} owner={owner} pending={pendingProjects(view, ws.id)} />
    </>
  );
}

function Settings({ ws, owner, pending }: { ws: WorkspaceView; owner: boolean; pending: ProjectView[] }) {
  const [err, setErr] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [rejecting, setRejecting] = useState<ProjectView | null>(null);
  const [dropping, setDropping] = useState(false);
  const { personOf } = usePeopleIndex(useMemo(() => pending.map((p) => p.createdBy), [pending]));
  const run = (task: Promise<unknown>) =>
    void task.then(
      () => setErr(""),
      (e) => setErr(errText(e)),
    );
  const memberApi = useMemo<MemberApi>(
    () => ({
      list: () => workspaceMembers(ws.id),
      add: (uid, role) => putWorkspaceMember(ws.id, uid, role),
      setRole: (uid, role) => putWorkspaceMember(ws.id, uid, role),
      remove: (uid) => removeWorkspaceMember(ws.id, uid),
    }),
    [ws.id],
  );
  const editable = createModeEditable(ws);
  const modeChoices = editable ? CREATE_MODE_MENU : [{ value: ws.createProject ?? "none", label: createModeLabel(ws.createProject ?? "none") }];

  return (
    <>
      <PageError text={err} />
      <SettingsGroup title={ws.name} icon={<Building2 />} hint={ws.builtin ? "内置工作区, 所有账号都在" : undefined}>
        <SettingRow title="名称" value={<span className="text-sm text-muted-foreground">{ws.name}</span>} onOpen={owner && !ws.builtin ? () => setRenaming(true) : undefined} />
        <MenuRow<CreateProjectMode> title="谁能新建项目" value={ws.createProject ?? "none"} choices={modeChoices} disabled={!editable} note={ws.builtin ? NOVICE_NOTE : undefined} onPick={(createProject) => run(patchWorkspace(ws.id, { createProject }))} />
      </SettingsGroup>
      <MemberGroup title="成员" roles={WORKSPACE_ROLES} api={memberApi} removable={!ws.builtin} pickerTitle={`添加成员到 ${ws.name}`} removeNote="移出后看不到只对本工作区可见的项目。" onError={setErr} />
      <SettingsGroup title="待审批项目" icon={<ClipboardCheck />} count={pending.length}>
        {!pending.length && <SettingRow title="没有待审批的项目" dim />}
        {pending.map((p) => (
          <SettingRow
            key={p.id}
            title={p.name}
            sub={`${personOf(p.createdBy).name} 发起 · ${labelOf(ACCESS_CHOICES, p.access)}`}
            actions={
              <MoreMenu
                items={[
                  { label: "通过", onSelect: () => run(approveProject(p.id)) },
                  { label: "驳回", danger: true, onSelect: () => setRejecting(p) },
                ]}
              />
            }
          />
        ))}
      </SettingsGroup>
      {owner && !ws.builtin && (
        <SettingsGroup title="危险操作" icon={<TriangleAlert />}>
          <SettingRow title="删除工作区" sub="里面还有项目时不能删" danger onOpen={() => setDropping(true)} />
        </SettingsGroup>
      )}

      <NameDialog open={renaming} onOpenChange={setRenaming} title="工作区名称" initial={ws.name} confirm="保存" onSubmit={(name) => patchWorkspace(ws.id, { name })} />
      <ConfirmDialog
        open={rejecting !== null}
        onOpenChange={(o) => !o && setRejecting(null)}
        title={`驳回 ${rejecting?.name ?? ""}?`}
        description="驳回等于删掉这个待审批项目, 发起人会看到它消失。"
        confirmLabel="驳回"
        tone="destructive"
        onConfirm={() => (rejecting ? rejectProject(rejecting.id) : undefined)}
      />
      <ConfirmDialog
        open={dropping}
        onOpenChange={setDropping}
        title={`删除工作区 ${ws.name}?`}
        description="只能删空的工作区; 成员关系一起删, 不能恢复。输入工作区名确认。"
        confirmText={ws.name}
        confirmLabel="删除工作区"
        tone="destructive"
        onConfirm={async () => {
          await deleteWorkspace(ws.id);
          nav("me", "workspaces");
        }}
      />
    </>
  );
}
