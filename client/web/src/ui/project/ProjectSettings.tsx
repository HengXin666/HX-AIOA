import { domainTarget, type MappingScope, type ProjectAccess, type ProjectView } from "@hx-aioa/protocol";
import { FolderTree, MessagesSquare, Settings2, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { findProject, useProjects } from "../../core/projects";
import { KitNotice, KitQuiet, KitRow, KitLoading, KitConfirm, KitInlineEdit, KitNameDialog } from "../kit";
import { ACCESS_CHOICES, domainCounts, PROJECT_ROLES, projectDomains, workspaceName } from "./admin-model";
import { addDomain, addProjectMember, deleteDomain, deleteProject, patchProject, projectMembers, removeProjectMember, renameDomain, setProjectRole } from "./api";
import { MemberGroup, type MemberApi } from "./ProjectMembers";
import { MappingEditor, MappingRow, MAPPING_TITLE } from "./MappingRow";
import { MoveChats } from "./MoveChats";
import { RepoChip, REPO_POINT } from "../chat/RepoChip";
import { InviteGroup } from "./ProjectInvite";
import { errText, MenuRow, MoreMenu, PageError, SettingsGroup } from "./parts";
import { closeSettings } from "./routes";
import { useChangeFace } from "../shell/change-face";
import { DomainFace, ProjectFaceEdit } from "../shell/PlaceFace";

// 项目设置 (#348, #393 起在消息栏详情区 #/chat/_project/<id>, 从切换器的项目行打开): 名称 / 头像 (#411) / 可见性是行, 成员与域 (头像 #457) 各一组加号, 邀请码一行 (#416), 移动群一个弹层, 底部删除项目; 入口只看 ProjectView.manage
type Domain = ProjectView["domains"][number];
type Ask = { kind: "rename"; domain: Domain } | { kind: "drop"; domain: Domain } | { kind: "map"; domain: Domain } | { kind: "new" } | null;

export default function ProjectSettings({ id }: { id: string }) {
  const { view, loaded } = useProjects();
  const p = findProject(view, id);
  if (!p) return loaded ? <KitQuiet icon={<FolderTree />}>项目不存在或看不到</KitQuiet> : <KitLoading />;
  if (!p.manage || p.builtin) return <KitNotice tone="muted">只有能管理这个项目的人能改设置</KitNotice>;
  return <Settings key={p.id} p={p} wsName={workspaceName(view, p.workspace)} />;
}

function Settings({ p, wsName }: { p: ProjectView; wsName: string }) {
  const [err, setErr] = useState("");
  const [moving, setMoving] = useState(false);
  const changeFace = useChangeFace();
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
  const scope = useMemo(() => ({ kind: "project", id: p.id }) as MappingScope, [p.id]);
  const mapDomain = useMemo<MappingScope | null>(() => (ask?.kind === "map" ? ({ kind: "domain", id: domainTarget(ask.domain.id) } as MappingScope) : null), [ask]);
  const counts = domainCounts(p);
  const domains = projectDomains(p);

  return (
    <>
      <PageError text={err} />
      {p.status === "pending" && <KitNotice tone="warning">等工作区管理员审批, 通过后别人才看得到</KitNotice>}
      {/* 项目层映射的 hxoa 工作区的 Git 仓库 (#845, 切点 ui.project.repo) 排在页头说明行 */}
      <SettingsGroup title={p.name} icon={<Settings2 />} hint={<span className="flex min-w-0 items-center gap-2">工作区 {wsName}<RepoChip repo={p.repoInherit ?? null} point={REPO_POINT.project} /></span>}>
        <KitRow size="sm" lines={1} title="名称" value={<KitInlineEdit label="项目名称" value={p.name} onSave={(name) => patchProject(p.id, { name })} className="text-sm text-muted-foreground" />} />
        <KitRow size="sm" lines={1} title="头像" sub={p.icon ? "点开看大图, 长按更换" : "还没设, 点头像设置"} value={<ProjectFaceEdit p={p} size="lg" />} />
        <MenuRow title="可见性" value={p.access} choices={ACCESS_CHOICES} onPick={(access: ProjectAccess) => run(patchProject(p.id, { access }))} />
      </SettingsGroup>
      <MemberGroup title="成员" roles={PROJECT_ROLES} api={memberApi} removable pickerTitle={`添加成员到 ${p.name}`} removeNote="移出后看不到项目下的群 (公开或工作区内的项目仍能看)。" onError={setErr} />
      <InviteGroup p={p} onError={setErr} />
      <SettingsGroup title="域" icon={<FolderTree />} count={domains.length} add={{ label: "新建域", onClick: () => setAsk({ kind: "new" }) }}>
        {!domains.length && <KitRow size="sm" lines={1} title="还没有域" sub="群直接放在项目下" dim />}
        {domains.map((d) => (
          ask?.kind === "rename" && ask.domain.id === d.id ? (
            <div key={d.id} className="px-3 py-1.5">
              <KitInlineEdit label="域名称" value={d.name} editing onEditingChange={(on) => !on && setAsk(null)} onSave={(name) => renameDomain(p.id, d.id, name)} />
            </div>
          ) : <KitRow size="sm" lines={1}
            key={d.id}
            media={<DomainFace d={d} />}
            title={d.name}
            sub={`${counts.get(d.id) ?? 0} 个群`}
            actions={
              <MoreMenu
                items={[
                  { label: "重命名", onSelect: () => setAsk({ kind: "rename", domain: d }) },
                  { label: "更换头像", onSelect: () => changeFace({ kind: "domain", project: p.id, id: d.id }) },
                  "sep",
                  { label: MAPPING_TITLE, onSelect: () => setAsk({ kind: "map", domain: d }) },
                  "sep",
                  { label: "删除", danger: true, onSelect: () => setAsk({ kind: "drop", domain: d }) },
                ]}
              />
            }
          />
        ))}
      </SettingsGroup>
      <MappingRow scope={scope} editable />
      <SettingsGroup title="群" icon={<MessagesSquare />} count={p.chats.length}>
        <KitRow size="sm" lines={1} title="移动群" sub="在本项目的域之间挪" value={<span className="text-sm text-muted-foreground">{p.chats.length} 个群</span>} onOpen={() => setMoving(true)} />
      </SettingsGroup>
      <SettingsGroup title="危险操作" icon={<TriangleAlert />}>
        <KitRow size="sm" lines={1} title="删除项目" sub="成员, 域与提醒设置一起删, 群移出项目" danger onOpen={() => setDropping(true)} />
      </SettingsGroup>

      <KitNameDialog open={ask?.kind === "new"} onClose={() => setAsk(null)} title="新建域" description={`域是 ${p.name} 里的固定划分, 所有人看到同样的结构`} placeholder="域名称, 如 需求" confirm="新建" onSubmit={(name) => addDomain(p.id, name)} />
      <KitConfirm
        open={ask?.kind === "drop"}
        onOpenChange={(o) => !o && setAsk(null)}
        title={`删除域 ${ask?.kind === "drop" ? ask.domain.name : ""}?`}
        description="域里的群平铺到项目下, 域的提醒设置一起删。"
        action="删除"
        danger
        onConfirm={() => (ask?.kind === "drop" ? deleteDomain(p.id, ask.domain.id) : undefined)}
      />
      {mapDomain && ask?.kind === "map" && <MappingEditor scope={mapDomain} title={`${ask.domain.name}的${MAPPING_TITLE}`} open onClose={() => setAsk(null)} />}
      <MoveChats project={p} open={moving} onOpenChange={setMoving} />
      <KitConfirm
        open={dropping}
        onOpenChange={setDropping}
        title={`删除项目 ${p.name}?`}
        description="成员, 域, 域的提醒设置与项目邀请一起删, 群移出项目; 不能恢复。输入项目名确认。"
        confirmText={p.name}
        action="删除项目"
        danger
        onConfirm={async () => {
          await deleteProject(p.id);
          closeSettings();
        }}
      />
    </>
  );
}
