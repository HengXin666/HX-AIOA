import type { Route } from "../core";
import { PROJECT_MEMBER_ROUTES } from "./api-members";
import { PLACE_ROUTES } from "./api-places";
import { PROJECT_ROUTES } from "./api-projects";
import { WORKSPACE_ROUTES } from "./api-workspaces";

// 工作区, 项目, 成员, 域, 群位置与星标 (#259)
export const PROJECTS_ROUTES: Route[] = [...WORKSPACE_ROUTES, ...PROJECT_ROUTES, ...PROJECT_MEMBER_ROUTES, ...PLACE_ROUTES];
