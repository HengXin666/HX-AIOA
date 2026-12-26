import { opRow, SENSITIVE, type OpDef, type OpPerm } from "./ops-def";

// 人在 Web 上能做, Agent 还没有命令的 op (文档页标 "Agent 暂不可用"); 来源是服务端路由表 (server/src/**/api*.ts, cloud-agent/api.ts, accounts/api.ts) 与 Web 的操作
const MEMBER: OpPerm = "member";
const ADMIN: OpPerm = "admin";
const OWNER: OpPerm = "owner";
const WEB = (http: string) => ({ http, web: true });
const I861 = "#861";

const msg = opRow("msg");
const grant = opRow("grant");
const gateway = opRow("gateway");
const workspace = opRow("workspace");
const admin = opRow("admin");
const plugin = opRow("plugin");
const system = opRow("system");

export const PEOPLE_OPS: readonly OpDef[] = [
  msg("favorite", "收藏一条消息", MEMBER, WEB("PUT /api/v1/favorites/{seq}")),
  msg("dm", "发起私聊", MEMBER, WEB("POST /api/v1/dms")),

  grant("issue", "颁发外接令牌: 选范围, 权限, 有效期与触发方式", MEMBER, WEB("POST /api/v1/ctx-grants"), SENSITIVE),
  grant("list", "列我颁发的外接令牌", MEMBER, WEB("GET /api/v1/ctx-grants")),
  grant("perms", "在线改一把令牌的权限, 留审计", MEMBER, WEB("PATCH /api/v1/ctx-grants/{id}"), { sensitive: true, issue: "#882" }),
  grant("reset", "重新生成令牌, 旧的作废", MEMBER, WEB("POST /api/v1/ctx-grants/{id}/reset"), SENSITIVE),
  grant("revoke", "吊销一把令牌", MEMBER, WEB("DELETE /api/v1/ctx-grants/{id}"), SENSITIVE),
  grant("filter", "改外接令牌收哪些消息的过滤规则", MEMBER, WEB("PUT /api/v1/ctx-filters/{id}")),
  grant("group-key", "给群接入定时巡群 Agent, 颁发群密钥", OWNER, WEB("POST /api/v1/chats/{channel}/agents"), SENSITIVE),
  grant("group-key-rotate", "换一把群密钥", OWNER, WEB("POST /api/v1/chats/{channel}/agents/{keyId}/rotate"), SENSITIVE),
  grant("group-key-remove", "移除群里的定时巡群 Agent", OWNER, WEB("DELETE /api/v1/chats/{channel}/agents/{keyId}"), SENSITIVE),
  grant("api-key", "颁发接口密钥, 如只能发消息的消息推送 key", OWNER, WEB("POST /api/v1/keys"), { sensitive: true, issue: "#745" }),

  gateway("connect", "接入云 Agent 网关", MEMBER, WEB("POST /api/v1/cloud-agent/gateways"), SENSITIVE),
  gateway("edit", "改网关接入的名称与地址", MEMBER, WEB("PATCH /api/v1/cloud-agent/gateways/{id}"), SENSITIVE),
  gateway("remove", "删除网关接入", MEMBER, WEB("DELETE /api/v1/cloud-agent/gateways/{id}"), SENSITIVE),
  gateway("health", "探活网关", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/health")),
  gateway("quota", "看网关额度", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/quota")),
  gateway("accounts", "列网关里的账号与忙闲", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/accounts")),
  gateway("account-quota", "看一个账号的额度", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/quota")),
  gateway("account-quotas", "一批账号的额度 (侧栏补齐过期额度)", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/account-quotas"), { issue: "#1571" }),
  gateway("account-edit", "改账号的名字与头像", MEMBER, WEB("PATCH /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}")),
  gateway("proxy", "看账号当前的出口 IP", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/proxy"), { issue: I861 }),
  gateway("proxy-rotate", "换出口 IP, 被拒时也会自动换", MEMBER, WEB("POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/proxy/rotate"), { sensitive: true, issue: I861 }),
  gateway("chat-new", "在账号下新开对话 (网关里叫项目)", MEMBER, WEB("POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects")),
  gateway("chat-list", "列账号下的对话", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects")),
  gateway("chat-read", "读一个对话的记录", MEMBER, WEB("GET /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/messages")),
  gateway("chat-send", "在对话里发一句", MEMBER, WEB("POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/messages")),
  gateway("chat-stop", "停下对话里正在跑的回复", MEMBER, WEB("POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}/stop")),
  gateway("chat-delete", "删除一个对话", MEMBER, WEB("DELETE /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/projects/{projectId}"), SENSITIVE),
  gateway("group-create", "新建网关 Agent 分组", MEMBER, WEB("POST /api/v1/cloud-agent/gateways/{id}/groups")),
  gateway("group-rename", "改网关 Agent 分组的名字", MEMBER, WEB("PATCH /api/v1/cloud-agent/gateways/{id}/groups/{groupId}")),
  gateway("group-delete", "删除网关 Agent 分组", MEMBER, WEB("DELETE /api/v1/cloud-agent/gateways/{id}/groups/{groupId}")),
  gateway("watch", "盯一个账号的回复, 到了后台提醒", MEMBER, WEB("POST /api/v1/cloud-agent/gateways/{id}/accounts/{accountId}/watch"), { issue: "#685" }),

  workspace("mapping", "把群, 域或项目映射到本机工作区", ADMIN, WEB("PUT /api/v1/mappings/{scope}"), SENSITIVE),
  workspace("agent-ws", "给云 Agent 账号开关逻辑工作区", MEMBER, WEB("PUT /api/v1/hxoa/agent-ws/{gateway}/{account}"), { sensitive: true, issue: "#749" }),
  workspace("grant-ws", "给已接入的 Agent (一把外接令牌) 补授逻辑工作区", MEMBER, WEB("PUT /api/v1/hxoa/grant-ws/{id}"), { sensitive: true, issue: "#1692" }),
  workspace("machine-order", "排工作区连哪台机器的先后", MEMBER, WEB("PUT /api/v1/hxoa/order")),
  workspace("session-reset", "重置群里 Agent 的工作区会话", ADMIN, WEB("POST /api/v1/chats/{channel}/workspace/agents/{tok}/reset"), SENSITIVE),

  admin("workspace-create", "新建工作区", MEMBER, WEB("POST /api/v1/workspaces"), SENSITIVE),
  admin("workspace-rename", "改工作区的名字", ADMIN, WEB("PATCH /api/v1/workspaces/{id}"), SENSITIVE),
  admin("workspace-icon", "换工作区图标", ADMIN, WEB("PATCH /api/v1/workspaces/{id}"), SENSITIVE),
  admin("workspace-members", "加人进工作区或改角色", ADMIN, WEB("PUT /api/v1/workspaces/{id}/members"), SENSITIVE),
  admin("workspace-delete", "删除工作区", ADMIN, WEB("DELETE /api/v1/workspaces/{id}"), SENSITIVE),
  admin("project-create", "新建项目", MEMBER, WEB("POST /api/v1/projects"), SENSITIVE),
  admin("project-rename", "改项目的名字", ADMIN, WEB("PATCH /api/v1/projects/{id}"), SENSITIVE),
  admin("project-icon", "换项目图标", ADMIN, WEB("PATCH /api/v1/projects/{id}"), SENSITIVE),
  admin("project-members", "管项目成员: 加人, 改角色, 移出", ADMIN, WEB("POST /api/v1/projects/{id}/members"), SENSITIVE),
  admin("project-invite", "生成项目邀请", ADMIN, WEB("POST /api/v1/projects/{id}/invites"), SENSITIVE),
  admin("project-approve", "批准加入项目的申请", ADMIN, WEB("POST /api/v1/projects/{id}/approve"), SENSITIVE),
  admin("project-delete", "删除项目", ADMIN, WEB("DELETE /api/v1/projects/{id}"), SENSITIVE),
  admin("domain-create", "在项目里新建域", ADMIN, WEB("POST /api/v1/projects/{id}/domains"), SENSITIVE),
  admin("domain-rename", "改域的名字", ADMIN, WEB("PATCH /api/v1/projects/{id}/domains/{domain}"), SENSITIVE),
  admin("domain-delete", "删除域", ADMIN, WEB("DELETE /api/v1/projects/{id}/domains/{domain}"), SENSITIVE),
  admin("group-create", "建群", MEMBER, WEB("POST /api/v1/chats"), SENSITIVE),
  admin("group-rename", "改群名与群设置", ADMIN, WEB("PATCH /api/v1/chats/{channel}"), SENSITIVE),
  admin("group-avatar", "换群头像", ADMIN, WEB("PUT /api/v1/avatars"), SENSITIVE),
  admin("group-move", "把群移到别的项目或域", ADMIN, WEB("PUT /api/v1/chats/{channel}/place"), SENSITIVE),
  admin("group-members", "管群成员: 加人, 改角色, 移出", ADMIN, WEB("POST /api/v1/chats/{channel}/members"), SENSITIVE),
  admin("group-invite", "生成群邀请", ADMIN, WEB("POST /api/v1/chats/{channel}/invites"), SENSITIVE),
  admin("group-clear", "清空群消息", OWNER, WEB("DELETE /api/v1/chats/{channel}/messages"), SENSITIVE),
  admin("group-delete", "删除群", OWNER, WEB("DELETE /api/v1/chats/{channel}"), SENSITIVE),
  admin("profile", "改自己的昵称与头像", MEMBER, WEB("PATCH /api/v1/me")),
  admin("user-invite", "生成注册邀请", ADMIN, WEB("POST /api/v1/invites"), SENSITIVE),
  admin("user-approve", "批准注册的账号", ADMIN, WEB("POST /api/v1/users/{id}/approve"), SENSITIVE),
  admin("user-delete", "删除账号", OWNER, WEB("DELETE /api/v1/users/{id}"), SENSITIVE),

  plugin("install", "从插件源安装插件", OWNER, WEB("POST /api/v1/plugins/{id}/install"), SENSITIVE),
  plugin("update", "更新插件", OWNER, WEB("POST /api/v1/plugins/{id}/update"), SENSITIVE),
  plugin("uninstall", "卸载插件", OWNER, WEB("DELETE /api/v1/plugins/{id}"), SENSITIVE),
  plugin("enable", "为自己开关一个插件", MEMBER, WEB("PUT /api/v1/plugins/{id}/enabled")),
  plugin("allow", "允许成员使用一个插件", ADMIN, WEB("PUT /api/v1/plugin-allow/{id}"), SENSITIVE),
  plugin("trust", "信任一个插件或插件源", ADMIN, WEB("PUT /api/v1/plugin-trust/{id}"), SENSITIVE),
  plugin("source-add", "添加第三方插件源", ADMIN, WEB("POST /api/v1/plugin-sources"), SENSITIVE),
  plugin("settings", "改插件设置", MEMBER, WEB("PUT /api/v1/plugin-settings/{id}")),
  plugin("command", "运行插件提供的命令", MEMBER, WEB("POST /api/v1/plugin-command/{id}/{command}")),
  plugin("share", "把插件数据共享给别人", MEMBER, WEB("POST /api/v1/shares")),

  system("settings", "改实例设置", OWNER, WEB("PATCH /api/v1/settings"), SENSITIVE),
  system("prompts", "改提示词", OWNER, WEB("PUT /api/v1/prompts/{id}"), SENSITIVE),
  system("rules", "加或改推送规则", OWNER, WEB("POST /api/v1/rules"), SENSITIVE),
  system("sources", "接入数据源", OWNER, WEB("POST /api/v1/sources"), SENSITIVE),
  system("senders", "改系统发送者的名字与图标", OWNER, WEB("PATCH /api/v1/senders/{sid}")),
  system("probe-add", "加主机探针", OWNER, WEB("POST /api/v1/probes"), SENSITIVE),
  system("probe-remove", "移除主机探针", OWNER, WEB("DELETE /api/v1/probes/{id}"), SENSITIVE),
  system("shell", "开网页终端", OWNER, WEB("POST /api/v1/shell/ticket"), SENSITIVE),
  system("push-bot", "在群里建推送机器人", OWNER, WEB("POST /api/v1/chats/{channel}/bots"), SENSITIVE),
  system("drive-grant", "授权网盘目录", OWNER, WEB("PUT /api/v1/drive/grants"), SENSITIVE),
  system("cf-usage", "看 Cloudflare 额度用量", OWNER, WEB("GET /api/v1/cf/usage")),
  system("workflow-create", "建工作流", MEMBER, WEB("POST /api/v1/flows")),
  system("workflow-run", "运行工作流", MEMBER, WEB("POST /api/v1/flows/{id}/run")),
];
