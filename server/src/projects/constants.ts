import { API_V1, type ProjectRole, type ProjectStatus } from "@hx-aioa/protocol";

export const ROLE_ADMIN: ProjectRole = "admin";
export const ROLE_MEMBER: ProjectRole = "member";
export const STATUS_ACTIVE: ProjectStatus = "active";
// 迁移时系统建的邀请制项目, 收旧 chatFolders 里的群
export const MY_PROJECT_ID = "j:mine";
export const MY_PROJECT_NAME = "我的项目";
export const SETTING_CHAT_FOLDERS = "chatFolders";
export const PROJECTS_DONE_KEY = "projects_v1";
export const NOTIFY_DONE_KEY = "notify_v1";
export const PROJECT_INVITE_PREFIX = "hxp_";
export const WORKSPACE_ID_PREFIX = "w:";
export const PROJECT_ID_PREFIX = "j:";
export const DOMAIN_ID_PREFIX = "d_";
// 同一人 300 到 500ms 内的项目变化合并成一帧
export const FEED_DEBOUNCE_MS = 400;
export const PROJECTS_FRAME = "projects";
// 待审批项目卡进审批人自己的通知群 self:<uid>:project-approval
export const APPROVAL_ROOM = "project-approval";
export const APPROVAL_TITLE = "待审批项目";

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
export const PATH_PROJECT_STARS = `${API_V1}/stars`;

export const ERR_NO_WORKSPACE = "工作区不存在";
export const ERR_NO_PROJECT = "项目不存在";
export const ERR_NO_DOMAIN = "域不存在";
export const ERR_NOVICE_LOCKED = "新手村不能改这一项";
export const ERR_NAME_EMPTY = "名字不能为空";
export const ERR_NAME_LONG = "名字过长";
export const ERR_NO_MEMBER = "不是成员";
export const ERR_NO_ACCOUNT = "没有这个账号";
export const ERR_PENDING = "项目还在等审批";
export const ERR_LAST_ADMIN = "项目至少要留一个管理员";
