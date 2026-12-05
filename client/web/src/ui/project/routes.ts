import { link, nav } from "../../app/router";

// 项目与工作区的设置跟着对象走 (#393): 画在消息栏的详情区, 左边仍是项目列表; 段名带 _ 前缀, 不会和群 id 撞
export const PROJECT_SETTINGS_SEG = "_project";
export const WORKSPACE_SETTINGS_SEG = "_ws";
export const SETTINGS_SEGS: readonly string[] = [PROJECT_SETTINGS_SEG, WORKSPACE_SETTINGS_SEG];

export const projectSettingsLink = (id: string): string => link("chat", PROJECT_SETTINGS_SEG, id);
export const workspaceSettingsLink = (id: string): string => link("chat", WORKSPACE_SETTINGS_SEG, id);
export const openProjectSettings = (id: string): void => nav("chat", PROJECT_SETTINGS_SEG, id);
export const openWorkspaceSettings = (id: string): void => nav("chat", WORKSPACE_SETTINGS_SEG, id);
export const closeSettings = (): void => nav("chat");
