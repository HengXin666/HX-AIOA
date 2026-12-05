import { API_V1 } from "@hx-aioa/protocol";

// 工作区与项目接口 (#259), 与服务端 server/src/projects/constants.ts 同值; 协议里没有这些路径
export const PATH_WORKSPACES = `${API_V1}/workspaces`;
export const PATH_WORKSPACE = `${PATH_WORKSPACES}/{id}`;
export const PATH_WORKSPACE_MEMBERS = `${PATH_WORKSPACE}/members`;
export const PATH_WORKSPACE_MEMBER = `${PATH_WORKSPACE_MEMBERS}/{uid}`;
export const PATH_PROJECTS = `${API_V1}/projects`;
export const PATH_PROJECT = `${PATH_PROJECTS}/{id}`;
export const PATH_PROJECT_APPROVE = `${PATH_PROJECT}/approve`;
export const PATH_PROJECT_JOIN = `${PATH_PROJECT}/join`;
export const PATH_PROJECT_INVITES = `${PATH_PROJECT}/invites`;
export const PATH_PROJECT_MEMBERS = `${PATH_PROJECT}/members`;
export const PATH_PROJECT_MEMBER = `${PATH_PROJECT_MEMBERS}/{uid}`;
export const PATH_PROJECT_DOMAINS = `${PATH_PROJECT}/domains`;
export const PATH_PROJECT_DOMAIN = `${PATH_PROJECT_DOMAINS}/{domain}`;
export const PATH_CHAT_PLACE = `${API_V1}/chats/{channel}/place`;
export const PATH_STARS = `${API_V1}/stars`;

export const PROJECTS_FRAME = "projects";
// 未归类的群不在任何项目里, 切换器里也是一个节点; 只在本机用, 服务端没有这个 id
export const UNSORTED_PROJECT = "_unsorted";
export const UNSORTED_PROJECT_NAME = "未归类";
// 本机记住进入的项目, 键后接账号 id
export const STORAGE_PROJECT = "aioa.project:";
export const CACHE_PROJECTS = "projects";
