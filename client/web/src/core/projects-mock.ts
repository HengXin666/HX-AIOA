import { DM_PROJECT_ID, DM_PROJECT_NAME, NOVICE_WORKSPACE_ID, NOVICE_WORKSPACE_NAME, dmChannel, type ChatMeta, type CtxChatBot, type ProjectView, type ProjectsView, type UserPublic } from "@hx-aioa/protocol";

// 截图假数据 (#346), 照 #259 需求例子: 工作区 HX-OA → 产品组 / 开发组 / 测试组, 新手村 → 我的项目, 私聊; 每个群只在一个项目里
export const MOCK_NOW = Date.UTC(2026, 11, 5, 6, 0);
export const MOCK_ME = "u_hx";
const WS = "w:hxoa";

const person = (id: string, name: string, display: string, role: UserPublic["role"] = "member"): UserPublic => ({ id, name, display, role, status: "active", created: MOCK_NOW, avatar: `av_${id}` });
export const MOCK_USERS: UserPublic[] = [
  person(MOCK_ME, "hx", "恒心", "owner"),
  person("u_xm", "xiaoming", "小明"),
  person("u_xh", "xiaohong", "小红"),
  person("u_xy", "xiaoyu", "小雨"),
  person("u_aj", "ajie", "阿杰"),
  person("u_lw", "linwei", "林薇", "admin"),
  person("u_wl", "wanglei", "王磊"),
  person("u_cc", "chenchen", "陈晨"),
  person("u_zy", "zhangyu", "张宇"),
];

type Seed = { id: string; name: string; workspace: string; ord: number; role?: ProjectView["role"]; manage?: boolean; access?: ProjectView["access"]; status?: ProjectView["status"] };
const proj = (s: Seed, domains: [string, string][], chats: [string, string | undefined, string?][]): ProjectView => ({
  id: s.id,
  workspace: s.workspace,
  name: s.name,
  access: s.access ?? "workspace",
  status: s.status ?? "active",
  createdBy: MOCK_ME,
  created: MOCK_NOW,
  ord: s.ord,
  ...(s.role ? { role: s.role } : {}),
  manage: s.manage ?? s.role === "admin",
  domains: domains.map(([id, name], ord) => ({ id, name, ord })),
  // 第三项是群名: 只在我未加入时由服务端给
  chats: chats.map(([channel, domain, title], ord) => ({ channel, ord, ...(domain ? { domain } : {}), ...(title ? { title } : {}) })),
});

const dm: ProjectView = { ...proj({ id: DM_PROJECT_ID, name: DM_PROJECT_NAME, workspace: "", ord: 0, role: "member" }, [], []), builtin: "dm", access: "invite" };

export const MOCK_PROJECTS: ProjectsView = {
  workspaces: [
    { id: NOVICE_WORKSPACE_ID, name: NOVICE_WORKSPACE_NAME, builtin: true, ord: 0, member: true, manage: false, create: "no" },
    { id: WS, name: "HX-OA", builtin: false, ord: 1, member: true, manage: true, create: "direct", createProject: "approval" },
  ],
  projects: [
    dm,
    proj({ id: "j:product", name: "产品组", workspace: WS, ord: 0, role: "admin" }, [["d_req", "需求"], ["d_design", "设计"]], [["1001", "d_req"], ["1002", "d_req"], ["1003", "d_design"], ["1004", undefined]]),
    {
      ...proj({ id: "j:dev", name: "开发组", workspace: WS, ord: 1, role: "member", manage: true }, [["d_fe", "前端"], ["d_be", "后端"], ["d_rel", "发布"]], [["1101", "d_fe"], ["1102", "d_fe"], ["1103", "d_be"], ["1104", "d_be"], ["1105", "d_rel"]]),
      domains: [
        { id: "d_fe", name: "前端", ord: 0 },
        { id: "d_be", name: "后端", ord: 1 },
        { id: "d_rel", name: "发布", ord: 2, notify: "mute" },
      ],
    },
    proj({ id: "j:qa", name: "测试组", workspace: WS, ord: 2, access: "invite", manage: true }, [["d_reg", "回归"]], [["1201", "d_reg", "回归测试"], ["1202", undefined, "测试周报"]]),
    proj({ id: "j:ops", name: "运营组", workspace: WS, ord: 3, role: "admin", status: "pending" }, [], []),
    proj({ id: "j:mine", name: "我的项目", workspace: NOVICE_WORKSPACE_ID, ord: 0, role: "admin", access: "invite" }, [], [["1301", undefined], ["1302", undefined]]),
  ],
  stars: [{ k: "project", id: "j:dev" }],
};

const chat = (channel: string, title: string, extra: Partial<ChatMeta> = {}): ChatMeta => ({ channel, title, members: 6, role: "member", read: 0, updated: MOCK_NOW, ...extra });
export const MOCK_CHATS: ChatMeta[] = [
  chat("1001", "需求评审", { pinned: true }),
  chat("1002", "竞品分析"),
  chat("1003", "视觉稿", { notify: "all" }),
  chat("1004", "产品周会"),
  chat("1101", "Web 端"),
  chat("1102", "安卓端"),
  chat("1103", "服务端"),
  chat("1104", "数据库", { notify: "mute" }),
  chat("1105", "发版通知", { notify: "default" }),
  chat("1301", "备忘杂项", { members: 1, role: "owner" }),
  chat("1302", "读书笔记", { members: 1, role: "owner" }),
  // 未归类: 不在任何项目里
  chat("1401", "临时讨论"),
  chat(dmChannel(MOCK_ME, "u_xm"), "小明", { kind: "dm", peer: "u_xm", avatar: "av_u_xm", members: 2 }),
  chat(dmChannel(MOCK_ME, "u_xh"), "小红", { kind: "dm", peer: "u_xh", avatar: "av_u_xh", members: 2 }),
];

// 两个外接机器人: 小明的助手可 @, 小红的 Codex 不可 @; 名字由服务端给
export const MOCK_BOTS: CtxChatBot[] = [
  { id: "ctx:ctx_xm01", name: "小明的助手", label: "助手", kind: "local", face: {}, issuer: { id: "u_xm", name: "小明" }, canMention: true, joined: true },
  { id: "ctx:ctx_xh01", name: "小红的 Codex", label: "Codex", kind: "local", face: { product: "codex" }, product: "codex", issuer: { id: "u_xh", name: "小红" }, canMention: false, joined: true },
];

// &local (#2419, ?chatmock 用): 本地 Agent 经 /ctx/status 上报后在线状态里的两行 (协议 localWork / localLine 的形状), 一个在干活, 一个没登录阻塞
export const LOCAL_TYPING = () => [
  { id: "ctx:ctx_local_a", name: "本地 Claude Code", until: Date.now() + 120_000, work: { state: "working" as const, turn: "working" as const, live: "工作中 · 写测试 · #123 · 3/5" } },
  { id: "ctx:ctx_local_b", name: "本地 Codex", until: Date.now() + 120_000, work: { state: "working" as const, turn: "blocked" as const, live: "阻塞 · 没登录 · token 过期" } },
];
