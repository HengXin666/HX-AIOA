import type { ProjectAccess, ProjectView } from "@hx-aioa/protocol";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { FolderTree, MessagesSquare, Settings2, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { findProject, useProjects } from "../../core/projects";
import { KitNotice, KitQuiet, KitRow } from "../kit";
import { ACCESS_CHOICES, domainCounts, PROJECT_ROLES, projectDomains, workspaceName } from "./admin-model";
import { addDomain, addProjectMember, deleteDomain, deleteProject, patchProject, projectMembers, removeProjectMember, renameDomain, setProjectRole } from "./api";
import { MemberGroup, type MemberApi } from "./ProjectMembers";
import { MoveChats } from "./MoveChats";
import { InviteGroup } from "./ProjectInvite";
import { errText, MenuRow, MoreMenu, NameDialog, PageError, SettingsGroup } from "./parts";
import { closeSettings } from "./routes";
import { DomainFace, domainFaceTarget, PlaceIconPicker, ProjectFace, projectTarget } from "../shell/PlaceFace";

// 项目设置 (#348, #393 起在消息栏详情区 #/chat/_project/<id>, 从切换器的项目行打开): 名称 / 头像 (#411) / 可见性是行, 成员与域 (头像 #457) 各一组加号, 邀请码一行 (#416), 移动群一个弹层, 底部删除项目; 入口只看 ProjectView.manage
type Domain = ProjectView["domains"][number];
type Ask = { kind: "rename"; domain: Domain } | { kind: "drop"; domain: Domain } | { kind: "face"; domain: Domain } | { kind: "new" } | null;

export default function ProjectSettings({ id }: { id: string }) {
  const { view, loaded } = useProjects();
  const p = findProject(view, id);
  if (!p) return <KitQuiet icon={<FolderTree />}>{loaded ? "项目不存在或看不到" : "加载中"}</KitQuiet>;
  if (!p.manage || p.builtin) return <KitNotice tone="muted">只有能管理这个项目的人能改设置</KitNotice>;
  return <Settings key={p.id} p={p} wsName={workspaceName(view, p.workspace)} />;
}

function Settings({ p, wsName }: { p: ProjectView; wsName: string }) {
  const [err, setErr] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const run = (task: Promise<unknown>) =>
    void task.then(
      () => setErr(""),
      (e) => setErr(errText(e)),
    );
  const memberApi = useMemo<MemberApi>(
    () => ({
      list: () => projectMembers(p.id),
      add: (uid, role) => addProjectMember(p.id, uid, role),
      setRole: (uid, role) => setProjectRole(p.id, uid, role),
      remove: (uid) => removeProjectMember(p.id, uid),
    }),
    [p.id],
  );
  const counts = domainCounts(p);
  const domains = projectDomains(p);

  return (
    <>
      <PageError text={err} />
      {p.status === "pending" && <KitNotice tone="warning">等工作区管理员审批, 通过后别人才看得到</KitNotice>}
      <SettingsGroup title={p.name} icon={<Settings2 />} hint={`工作区 ${wsName}`}>
        <KitRow size="sm" lines={1} title="名称" value={<span className="text-sm text-muted-foreground">{p.name}</span>} onOpen={() => setRenaming(true)} />
        <KitRow size="sm" lines={1} title="头像" sub={p.icon ? undefined : "还没设"} value={<ProjectFace p={p} />} onOpen={() => setPicking(true)} />
        <MenuRow title="可见性" value={p.access} choices={ACCESS_CHOICES} onPick={(access: ProjectAccess) => run(patchProject(p.id, { access }))} />
      </SettingsGroup>
      <MemberGroup title="成员" roles={PROJECT_ROLES} api={memberApi} removable pickerTitle={`添加成员到 ${p.name}`} removeNote="移出后看不到项目下的群 (公开或工作区内的项目仍能看)。" onError={setErr} />
      <InviteGroup p={p} onError={setErr} />
      <SettingsGroup title="域" icon={<FolderTree />} count={domains.length} add={{ label: "新建域", onClick: () => setAsk({ kind: "new" }) }}>
        {!domains.length && <KitRow size="sm" lines={1} title="还没有域" sub="群直接放在项目下" dim />}
        {domains.map((d) => (
          <KitRow size="sm" lines={1}
            key={d.id}
            media={<DomainFace d={d} />}
            title={d.name}
            sub={`${counts.get(d.id) ?? 0} 个群`}
            actions={
              <MoreMenu
                items={[
                  { label: "重命名", onSelect: () => setAsk({ kind: "rename", domain: d }) },
                  { label: "换头像", onSelect: () => setAsk({ kind: "face", domain: d }) },
                  { label: "删除", danger: true, onSelect: () => setAsk({ kind: "drop", domain: d }) },
                ]}
              />
            }
          />
        ))}
      </SettingsGroup>
      <SettingsGroup title="群" icon={<MessagesSquare />} count={p.chats.length}>
        <KitRow size="sm" lines={1} title="移动群" sub="在本项目的域之间挪" value={<span className="text-sm text-muted-foreground">{p.chats.length} 个群</span>} onOpen={() => setMoving(true)} />
      </SettingsGroup>
      <SettingsGroup title="危险操作" icon={<TriangleAlert />}>
        <KitRow size="sm" lines={1} title="删除项目" sub="成员, 域与提醒设置一起删, 群移出项目" danger onOpen={() => setDropping(true)} />
      </SettingsGroup>

      <NameDialog open={renaming} onOpenChange={setRenaming} title="项目名称" initial={p.name} confirm="保存" onSubmit={(name) => patchProject(p.id, { name })} />
      <NameDialog open={ask?.kind === "new"} onOpenChange={(o) => !o && setAsk(null)} title="新建域" description={`域是 ${p.name} 里的固定划分, 所有人看到同样的结构`} placeholder="域名称, 如 需求" confirm="新建" onSubmit={(name) => addDomain(p.id, name)} />
      <NameDialog open={ask?.kind === "rename"} onOpenChange={(o) => !o && setAsk(null)} title="重命名域" initial={ask?.kind === "rename" ? ask.domain.name : ""} confirm="保存" onSubmit={(name) => (ask?.kind === "rename" ? renameDomain(p.id, ask.domain.id, name) : Promise.resolve())} />
      <ConfirmDialog
        open={ask?.kind === "drop"}
        onOpenChange={(o) => !o && setAsk(null)}
        title={`删除域 ${ask?.kind === "drop" ? ask.domain.name : ""}?`}
        description="域里的群平铺到项目下, 域的提醒设置一起删。"
        confirmLabel="删除"
        tone="destructive"
        onConfirm={() => (ask?.kind === "drop" ? deleteDomain(p.id, ask.domain.id) : undefined)}
      />
      <MoveChats project={p} open={moving} onOpenChange={setMoving} />
      {picking && <PlaceIconPicker target={projectTarget(p)} onClose={() => setPicking(false)} />}
      {ask?.kind === "face" && <PlaceIconPicker target={domainFaceTarget(p, ask.domain)} onClose={() => setAsk(null)} />}
      <ConfirmDialog
        open={dropping}
        onOpenChange={setDropping}
        title={`删除项目 ${p.name}?`}
        description="成员, 域, 域的提醒设置与项目邀请一起删, 群移出项目; 不能恢复。输入项目名确认。"
        confirmText={p.name}
        confirmLabel="删除项目"
        tone="destructive"
        onConfirm={async () => {
          await deleteProject(p.id);
          closeSettings();
        }}
      />
    </>
  );
}
