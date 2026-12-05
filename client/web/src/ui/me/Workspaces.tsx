import { Badge } from "@hx/ui/ui/badge";
import { Building2 } from "lucide-react";
import { useState } from "react";
import { nav } from "../../app/router";
import { useProjects } from "../../core/projects";
import { KitQuiet } from "../kit";
import { workspaceSummaries } from "../project/admin-model";
import { createWorkspace } from "../project/api";
import { NameDialog, SettingRow, SettingsGroup } from "../project/parts";
import WorkspaceSettings from "./WorkspaceSettings";

// 我 → 管理 → 工作区 (#348): 一行一个我管理的工作区 (次行项目数, 右侧待审批数), 点开是工作区设置 #/me/workspaces/<id>; 主人右上加号新建
export default function Workspaces({ owner, arg }: { owner: boolean; arg?: string }) {
  const { view, loaded } = useProjects();
  const [adding, setAdding] = useState(false);
  if (arg) return <WorkspaceSettings id={arg} owner={owner} />;
  const list = workspaceSummaries(view);
  return (
    <>
      <SettingsGroup title="我管理的工作区" icon={<Building2 />} count={list.length} hint="工作区像文件夹, 把项目分组" add={owner ? { label: "新建工作区", onClick: () => setAdding(true) } : undefined}>
        {!list.length && <KitQuiet icon={<Building2 />}>{loaded ? "你还没有管理的工作区" : "加载中"}</KitQuiet>}
        {list.map(({ workspace: w, projects, pending }) => (
          <SettingRow key={w.id} title={w.name} sub={`${projects} 个项目`} value={pending ? <Badge variant="outline">{pending} 个待审批</Badge> : undefined} onOpen={() => nav("me", "workspaces", w.id)} />
        ))}
      </SettingsGroup>
      <NameDialog
        open={adding}
        onOpenChange={setAdding}
        title="新建工作区"
        description="你是新工作区的管理员, 之后可以加人, 设谁能新建项目"
        placeholder="工作区名称, 如 HX-OA"
        confirm="新建"
        onSubmit={async (name) => {
          const w = await createWorkspace(name);
          if (w) nav("me", "workspaces", w.id);
        }}
      />
    </>
  );
}
