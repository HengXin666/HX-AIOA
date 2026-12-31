import { appearance } from "../../core/appearance";
import type { SpaceWithState } from "@hx-aioa/protocol";
import { useTheme } from "@hx/ui/theme";
import { KitToaster } from "../kit/feedback";
import { useEffect } from "react";
import { STORAGE_REFRESH } from "../../core/constants";
import { STORAGE_CA_ACCOUNT } from "./constants";
import { CloudAgentSpace } from "./CloudAgentSpace";
import { KitImagePicker } from "../kit/image-picker";
import { FAILS_MOCK } from "./fails-mock";
import { LOCALS_MOCK } from "./locals-mock";
import { avatarMock, avatarMockMode, MOCK_HARK_ACCT, MOCK_HARK_NAME } from "../../core/avatar-state-mock";

// 只在 vite dev 且地址带 ?camock 时由 main.tsx 加载: 不登录, 用内存假数据看云 Agent 整页 (截图自检用), 生产包里剔除
const NOW = Date.now();
const MIN = 60_000;
const GW = "abcd1234";
const ACCOUNTS = [
  {
    id: "acc_1",
    email: "hengxin@example.com",
    name: "主力号",
    status: "online",
    groupId: "g_dispatch",
    pinned: true,
    lastActivityAt: NOW - 2 * MIN,
    botId: "bot1",
    sessionTitle: "插件重构",
    busy: true,
    activity: "正在思考: 拆分侧栏组件",
  },
  { id: "acc_2", email: "writer@example.com", name: "写作", status: "online", groupId: "g_wait", lastActivityAt: NOW - 50 * MIN, botId: "bot2", sessionTitle: "周报", avatarColor: "violet" },
  { id: "acc_3", email: "lab@example.com", name: "lab@example.com", status: "offline", groupId: "g_zero" },
  { id: "acc_4", email: "spare@example.com", name: "备用号", status: "online", groupId: "g_full", platform: "hark" },
];
// &migrate=before|after (#2123 迁移前后对照): 列表最上面加 Hark 主号 (网关账号 hark-01, 群里 恒心的 Hark 接的就是它), 头像 state 走假服务端 core/avatar-state-mock.ts;
// before 列表项不带 face.shown, 账号按 id 落到看板娘 (老逻辑); after 列表项带迁移后的 shown, 与群里那个 Agent 同一张
const MIGRATE = avatarMockMode();
const AVATARS = MIGRATE ? avatarMock(MIGRATE, GW) : null;
if (AVATARS) {
  const hark = AVATARS.state().holders.find((h) => h.holder.endsWith(`/${MOCK_HARK_ACCT}`));
  ACCOUNTS.unshift({ id: MOCK_HARK_ACCT, email: "hark-main@example.com", name: MOCK_HARK_NAME, status: "online", groupId: "g_dispatch", pinned: true, lastActivityAt: NOW - MIN, botId: "bot0", sessionTitle: "头像统一", ...(MIGRATE === "after" && hark ? { face: { shown: hark.shown } } : {}) } as (typeof ACCOUNTS)[number]);
}
const QUOTA: Record<string, unknown> = {
  acc_1: {
    accountId: "acc_1",
    meters: [
      { id: "daily", label: "今日额度", used: 620_000, limit: 1_000_000, unit: "token", percent: 62, resetAt: NOW + 5 * 60 * MIN },
      { id: "pool", label: "周期额度", used: 3_100_000, limit: 20_000_000, unit: "token", percent: 16 },
    ],
  },
  acc_2: { accountId: "acc_2", meters: [{ id: "daily", label: "今日额度", used: 930_000, limit: 1_000_000, unit: "token", percent: 93 }] },
  acc_3: { accountId: "acc_3", meters: [], error: "账号未登录" },
};
// 会话多到要分页: 一个聊天对话, 一个工作中的项目, 再加 60 个按时间排开的项目
const PROJECTS = [
  { id: "c_main", kind: "main", title: "", activityAt: NOW - 30 * MIN },
  { id: "p_1", kind: "project", title: "插件重构", status: "working", activityAt: NOW - MIN },
  { id: "p_2", kind: "project", title: "周报", status: "unread", activityAt: NOW - 50 * MIN },
  ...Array.from({ length: 60 }, (_, i) => ({ id: `p_x${i}`, kind: "project", title: `历史项目 ${i + 1}`, activityAt: NOW - (i + 2) * 60 * MIN })),
];
// 工作区授权浮窗 (#749 切片 2): 本机与 VPS 上同一仓库合成一项; &grant=none 是这个账号还没接入过群 (没有外接令牌), &ws=offline 是本机离线 (HX-AIOA 回落 VPS)
const Q = new URLSearchParams(location.search);
// &look=multica: 消息行用时间线排法 (外观 → 聊天样式); 不带是默认的 QQ 气泡 (#803)
if (Q.get("look") === "multica") appearance.set({ chat: "multica" });
const NONE = Q.get("grant") === "none";
const LOCAL_UP = Q.get("ws") !== "offline";
// &quota=bad: 额度回包是怪形状 (出口代理回了非 JSON 被读成 {}), 看取不到的说法与不崩
const QUOTA_BAD = Q.get("quota") === "bad";
const cand = (host: string, conn: string, path: string, online = true) => ({ conn, host, ws: `${conn}-w`, name: path.split("/").pop()!, path, online });
const AIOA_C = [cand("本机", "h1", "/home/loli/code/HX-AIOA", LOCAL_UP), cand("VPS", "h2", "/root/ws/HX-AIOA")];
const HOME_C = cand("本机", "h1", "/home/loli/code/HX-Home", LOCAL_UP);
const AGENT_WS = {
  grants: NONE ? [] : [{ id: "g1", name: "主力号" }],
  order: [
    { id: "h1", name: "本机", online: LOCAL_UP },
    { id: "h2", name: "VPS", online: true },
  ],
  workspaces: [
    { key: "github.com/hengxin666/hx-aioa", name: "HX-AIOA", remote: "https://github.com/HengXin666/HX-AIOA.git", pick: LOCAL_UP ? AIOA_C[0]! : AIOA_C[1]!, candidates: AIOA_C, on: !NONE, mapped: false },
    { key: "github.com/hengxin666/hx-home", name: "HX-Home", pick: HOME_C, candidates: [HOME_C], on: false, mapped: !NONE },
    { key: "github.com/hengxin666/notes", name: "notes", pick: cand("VPS", "h2", "/root/ws/notes"), candidates: [cand("VPS", "h2", "/root/ws/notes")], on: false, mapped: false },
  ],
  guide: "",
};
const agentGuide = () =>
  `我给你授权了这些工作区 (同一个仓库在几台机器上时由 AIOA 按机器顺序挑在线的那台):\n${AGENT_WS.workspaces.filter((w) => w.on || w.mapped).map((w) => `- ${w.name}${w.remote ? ` (${w.remote})` : ""}`).join("\n")}\n\n用 \`hxaioa workspaces\` 拿最新列表与每个工作区的登录命令 (每项一个 HXOA_PROFILE), 按它连。`;
function agentWs(method: string, body: unknown): unknown {
  if (method === "PUT") {
    const keys = (body as { keys: string[] }).keys;
    for (const w of AGENT_WS.workspaces) w.on = keys.includes(w.key);
  }
  return { ...AGENT_WS, guide: AGENT_WS.grants.length ? agentGuide() : "" };
}
const MESSAGES = [
  { id: "m1", role: "user", text: "帮我把云 Agent 页按账号重构一下", blocks: [], createdAt: NOW - 12 * MIN },
  {
    id: "m2",
    role: "assistant",
    text: "好的, 先看接口:\n\n- 账号列表带邮箱\n- 单账号额度\n- 项目对话",
    blocks: [
      { type: "markdown", text: "好的, 先看接口:\n\n- 账号列表带邮箱\n- 单账号额度\n- 项目对话" },
      { type: "tool", name: "read_file", status: "done", summary: "src/main/web/restApi.ts" },
    ],
    createdAt: NOW - 11 * MIN,
  },
  { id: "m3", role: "user", text: "额度够不够跑完?", blocks: [], createdAt: NOW - 3 * MIN },
  { id: "m4", role: "assistant", text: "", blocks: [{ type: "error", text: "上游超时, 已重试 3 次" }], createdAt: NOW - 2 * MIN },
  // 只有附件 (图片有地址, 文件是云端内部引用) 与什么都没有的消息: 后者不画气泡
  {
    id: "m5",
    role: "assistant",
    text: "[图片] 架构图.png [文件] 周报.pdf",
    blocks: [],
    media: [
      { kind: "image", name: "架构图.png", url: "/icon-192.png", mime: "image/png" },
      { kind: "file", name: "周报.pdf", mime: "application/pdf", size: 245_000 },
    ],
    createdAt: NOW - MIN,
  },
  { id: "m6", role: "assistant", text: "", blocks: [], createdAt: NOW - MIN },
];
const RUNS = [
  { messageId: "m9", accountId: "acc_1", projectId: "c_main", text: "继续把安卓端也改了", at: NOW - MIN, status: "running" },
  { messageId: "m3", accountId: "acc_1", projectId: "c_main", text: "额度够不够跑完?", at: NOW - 3 * MIN, status: "error", error: "上游超时", doneAt: NOW - 2 * MIN },
  { messageId: "m7", accountId: "acc_2", projectId: "p_2", text: "写本周周报", at: NOW - 40 * MIN, status: "done", doneAt: NOW - 38 * MIN },
];

const STATS = [
  { room: "g1", name: "UI/UX产研大群", sent: 128, done: 109, failed: 6, timeout: 4, running: 3, queued: 1 },
  { room: "g2", name: "后端群", sent: 57, done: 52, failed: 1, timeout: 2, running: 1, queued: 0 },
  { room: "g3", name: "点子待办", sent: 9, done: 9, failed: 0, timeout: 0, running: 0, queued: 0 },
];

const RECEIPTS = [
  { agent: "c1", name: "Hark-前端", room: "g1", roomName: "UI/UX产研大群", turns: 42, receipts: 40, missed: [15600, 15611], savedMs: 6 * 3_600_000 + 25 * 60_000, live: 1, listeners: [{ id: "ctx:pm", name: "NeKo-PM", via: "receipt", receipts: 31 }, { id: "u1", name: "HX", via: "receipt", receipts: 9 }, { id: "ctx:w", name: "盯梢脚本", via: "sub", receipts: 0 }] },
  { agent: "c2", name: "Hark-后端", room: "g2", roomName: "后端群", turns: 12, receipts: 12, missed: [], savedMs: 95 * 60_000, live: 0, listeners: [{ id: "ctx:pm", name: "NeKo-PM", via: "receipt", receipts: 12 }] },
];

// 后台提醒开关 (#416): POST /notify 来回切
const NOTIFY = { on: true };

// 云 Agent 清单 (server/src/cloud-agent/manifest.json) 挂的整页与页头动作 (#1359)
const CA_MOUNTS = [
  { id: "hengxin666.cloud-agent.space", slot: "space.page", host: "cloud-agent.space", title: "云 Agent" },
  { id: "hengxin666.cloud-agent.dispatch-stats", slot: "space.action", host: "dispatch.stats", title: "调度统计", order: 10 },
  { id: "hengxin666.cloud-agent.dispatch-fails", slot: "space.action", host: "dispatch.fails", title: "派活没接成", order: 20 },
  { id: "hengxin666.cloud-agent.receipt-stats", slot: "space.action", host: "receipt.stats", title: "回执监听", order: 30 },
].map((m) => ({ ...m, plugin: "hengxin666.cloud-agent" }));

// &many=N: 三个统计弹窗各撑到 N 行, 看列表在弹窗里自己滚 (#1735)
const MANY = Number(new URLSearchParams(location.search).get("many")) || 0;
function many<T extends object>(rows: T[], key: keyof T): T[] {
  if (rows.length >= MANY) return rows;
  return Array.from({ length: MANY }, (_, i) => ({ ...rows[i % rows.length]!, [key]: `${String(rows[i % rows.length]![key])}_${i}` }));
}

function route(path: string, method: string, body?: unknown, search = ""): unknown {
  const av = AVATARS?.route(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (av !== undefined) return av;
  if (path.endsWith("/plugin-contrib/mounts")) return { point: "mounts", card: "multiple", items: CA_MOUNTS };
  if (path.includes("/hxoa/agent-ws/")) return agentWs(method, body);
  if (path.endsWith("/auth/refresh")) return { access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: { id: "u1", name: "hx", display: "HX" } };
  // 有一台在线的 hxoa 接入, 浮窗才出 "工作区" 按钮
  if (path.includes("/hxoa")) return { conns: [{ id: "h1", name: "本机", base: "http://127.0.0.1:7788", at: NOW, kind: "hxoa", hello: { version: "1" } }] };
  // 调度统计 (#1159) 的假数据: 三个群, 一个有排队
  if (path.endsWith("/dispatch/stats")) return { since: NOW - 3 * 86_400_000, now: NOW, windowMs: 3 * 86_400_000, rooms: many(STATS, "room") };
  // 回执监听 (#1209) 的假数据: 两个桥接 Agent, 一个有挂着的订阅
  // 派活没接成 (#1294): 写作 (acc_2) 策略拒接, 备用号 (acc_4) 工作区没开, 账号行标拒接
  if (path.endsWith("/dispatch/fails")) return { ...FAILS_MOCK, rows: many(FAILS_MOCK.rows, "agentId") };
  // 人员池本地 Agent (#2496): 在干活, 没额度到点恢复, 要人, 在听, 离线各一
  if (path.endsWith("/local-agents")) return LOCALS_MOCK;
  if (path.endsWith("/receipts/stats")) return { since: NOW - 3 * 86_400_000, now: NOW, windowMs: 3 * 86_400_000, agents: many(RECEIPTS, "agent") };
  const p = path.replace(/^.*\/cloud-agent/, "");
  // lab 账号模拟 Hark 的 403 (出口 IP 被拦)
  if (p.includes("/accounts/acc_3/projects")) throw Object.assign(new Error("Hark API error 403"), { status: 403 });
  if (p === "/registry") return { rev: NOTIFY.on ? "r1" : "r0", ttl: 86_400, gateways: [{ id: GW, name: "VPS", base: "https://botark.example.com", role: "owner", ...(NOTIFY.on ? { notify: true } : {}) }] };
  if (p === "/gateways") return { gateways: [{ id: GW, name: "VPS", base: "https://botark.example.com", at: NOW, notify: { enabled: NOTIFY.on, id: "wh_1" } }] };
  if (p.endsWith("/notify") && method === "POST") return { enabled: (NOTIFY.on = !NOTIFY.on), id: "wh_1" };
  if (p.endsWith("/accounts"))
    return {
      // #906 三级分组树: 一级三类使用归属, 二级平台, 三级用途 / 状态
      groups: [
        { id: "g_root_aioa", name: "AIOA使用中", order: 0 },
        { id: "g_root_local", name: "本地使用中", order: 1 },
        { id: "g_root_idle", name: "未使用", order: 2 },
        { id: "g_hark", name: "Hark", parentId: "g_root_aioa" },
        { id: "g_dispatch", name: "调度中", parentId: "g_hark" },
        { id: "g_wait", name: "待命", parentId: "g_root_aioa" },
        { id: "g_full", name: "满额度", parentId: "g_root_idle" },
        { id: "g_zero", name: "额度0", parentId: "g_root_idle" },
        { id: "ungrouped", name: "未分组", parentId: "g_root_idle" },
      ],
      accounts: ACCOUNTS,
    };
  if (p.endsWith("/quota") && QUOTA_BAD) return {};
  if (p.endsWith("/quota") && p.includes("/accounts/")) return QUOTA[p.split("/")[4] ?? ""] ?? { accountId: "", meters: [] };
  if (p.endsWith("/quota")) return { accounts: Object.values(QUOTA), totals: [] };
  if (p.endsWith("/runs")) return { runs: RUNS };
  if (p.endsWith("/proxy")) return { proxy: { mode: "socks5", host: "203.0.113.24", port: 1080 } };
  if (p.endsWith("/projects") && method === "GET") return { projects: PROJECTS };
  // ?raw=1 (#2120 三 原始记录抽屉): 上游原文带解析时丢掉的字段
  if (p.includes("/messages")) return { messages: MESSAGES, ...(search.includes("raw=1") ? { raw: MESSAGES.map((m) => ({ ...m, upstream: { model: "gpt-5", finish: "stop" } })) } : {}) };
  if (p.endsWith("/direct")) throw new Error("no direct");
  return { ok: true };
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return real(input, init);
  try {
    const u = new URL(url, location.href);
    const r = await route(u.pathname, init?.method ?? "GET", typeof init?.body === "string" ? JSON.parse(init.body) : undefined, u.search);
    return r instanceof Response ? r : Response.json(r);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status) return Response.json({ error: (e as Error).message, code: "cloud_agent" }, { status });
    return new Response("", { status: 503 });
  }
};
localStorage.setItem(STORAGE_REFRESH, "mock");
localStorage.setItem(STORAGE_CA_ACCOUNT, ACCOUNTS[0]!.id);

const SPACE = { id: "widgets:hengxin666.cloud-agent", title: "云 Agent", panels: [{ items: [{ type: "cloud_agent" }] }] } as unknown as SpaceWithState;

// 默认暗色 ink, &theme=light 看浅色 (同 ?mock= 入口)
const THEME = new URLSearchParams(location.search).get("theme") === "light" ? "light" : "dark";

export default function CloudAgentHarness() {
  const { setMode, setAccent } = useTheme();
  useEffect(() => {
    setMode(THEME);
    setAccent("ink");
    // setMode / setAccent 每次换状态都是新函数, 放进依赖会无限重设主题
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <KitImagePicker>
      <div className="flex h-dvh w-full">
        <CloudAgentSpace space={SPACE} />
        <KitToaster />
      </div>
    </KitImagePicker>
  );
}
