import { Building2, FolderCog } from "lucide-react";
import { useProjects } from "../../core/projects";
import { managesAnyWorkspace } from "./admin-model";

// "我的" 里的两页 (#348) 的图标与入口条件: 工作区页只给管理任一工作区的人 (看服务端给的 WorkspaceView.manage)
export const WORKSPACES_ICON = <Building2 />;
export const PROJECT_ICON = <FolderCog />;
export const useManagesWorkspace = (): boolean => managesAnyWorkspace(useProjects().view);
