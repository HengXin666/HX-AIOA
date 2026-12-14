import type { SpaceWithState } from "@hx-aioa/protocol";
import { useTheme } from "@hx/ui/theme";
import { KitToaster } from "../kit/feedback";
import { useEffect } from "react";
import { STORAGE_REFRESH } from "../../core/constants";
import { STORAGE_CA_ACCOUNT } from "./constants";
import { CloudAgentSpace } from "./CloudAgentSpace";
import { KitImagePicker } from "../kit/image-picker";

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
    groupId: "g1",
    pinned: true,
    lastActivityAt: NOW - 2 * MIN,
    botId: "bot1",
    sessionTitle: "插件重构",
    busy: true,
    activity: "正在思考: 拆分侧栏组件",
  },
  { id: "acc_2", email: "writer@example.com", name: "写作", status: "online", groupId: "g1", lastActivityAt: NOW - 50 * MIN, botId: "bot2", sessionTitle: "周报", avatarColor: "violet" },
  { id: "acc_3", email: "lab@example.com", name: "lab@example.com", status: "offline", groupId: "ungrouped" },
];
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
const HXOA_STATE = {
  server: "hxoad/2.9.0",
  // &reach=ok 用本页地址当公网地址 (探测能通), &reach=slow 用不可路由的地址 (停在 正在验证 直到超时), 默认示例域名探测不通 (#626)
  publicUrl: ({ ok: location.origin, slow: "http://10.255.255.1" } as Record<string, string>)[new URLSearchParams(location.search).get("reach") ?? ""] ?? "https://fs.example.com",
  tunnel: { mode: "cf", state: "up" },
  workspaces: [
    {
      id: "w1",
      name: "HX-AIOA",
      path: "/home/loli/code/HX-AIOA",
      workers: true,
      exec: true,
      git: true,
      online: 1,
      tokens: [
        { id: "t1", label: "zhu-li-hao", online: true, ops: 12 },
        { id: "t2", label: "writer", online: false, lastSeen: "11-29 18:30", ops: 3 },
      ],
    },
  ],
};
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

// 后台提醒开关 (#416): POST /notify 来回切
const NOTIFY = { on: true };

function route(path: string, method: string): unknown {
  if (path.endsWith("/auth/refresh")) return { access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: { id: "u1", name: "hx", display: "HX" } };
  if (path.includes("/hxoa")) {
    // &state=fail: 读工作区失败 (hxoad 没回应), 看出错态
    if (path.endsWith("/state")) {
      if (new URLSearchParams(location.search).get("state") === "fail") throw Object.assign(new Error("hxoad 没有回应 (502)"), { status: 502 });
      return HXOA_STATE;
    }
    if (path.endsWith("/prompt")) return { prompt: `连接本机工作区: hxoa --base ${HXOA_STATE.publicUrl} --login hx_xxxxxxxx (示例)` };
    if (path.endsWith("/home")) {
      HXOA_STATE.workspaces.push({ id: "w9", name: "HX-AIOA-home", path: "/home/loli/code/HX-AIOA-home", workers: false, exec: true, git: false, online: 0, tokens: [] } as never);
      (HXOA_STATE.workspaces[0] as { home?: string }).home = "w9";
      return { id: "w9", path: "/home/loli/code/HX-AIOA-home" };
    }
    if (method === "PATCH") return { ok: true };
    if (method === "POST") return { token: { id: "t3", label: "new", online: false, ops: 0 }, prompt: `连接本机工作区: hxoa --base ${HXOA_STATE.publicUrl} --login hx_new (示例)` };
    return { conns: [{ id: "h1", name: "本机", base: "http://127.0.0.1:7788", at: NOW, kind: "hxoa", hello: { version: "1" } }] };
  }
  const p = path.replace(/^.*\/cloud-agent/, "");
  // lab 账号模拟 Hark 的 403 (出口 IP 被拦)
  if (p.includes("/accounts/acc_3/projects")) throw Object.assign(new Error("Hark API error 403"), { status: 403 });
  if (p === "/gateways") return { gateways: [{ id: GW, name: "VPS", base: "https://botark.example.com", at: NOW, notify: { enabled: NOTIFY.on, id: "wh_1" } }] };
  if (p.endsWith("/notify") && method === "POST") return { enabled: (NOTIFY.on = !NOTIFY.on), id: "wh_1" };
  if (p.endsWith("/accounts"))
    return {
      groups: [
        { id: "g1", name: "工作" },
        { id: "g2", name: "备用" },
        { id: "ungrouped", name: "未分组" },
      ],
      accounts: ACCOUNTS,
    };
  if (p.endsWith("/quota") && p.includes("/accounts/")) return QUOTA[p.split("/")[4] ?? ""] ?? { accountId: "", meters: [] };
  if (p.endsWith("/quota")) return { accounts: Object.values(QUOTA), totals: [] };
  if (p.endsWith("/runs")) return { runs: RUNS };
  if (p.endsWith("/proxy")) return { proxy: { mode: "socks5", host: "203.0.113.24", port: 1080 } };
  if (p.endsWith("/projects") && method === "GET") return { projects: PROJECTS };
  if (p.includes("/messages")) return { messages: MESSAGES };
  if (p.endsWith("/direct")) throw new Error("no direct");
  return { ok: true };
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return real(input, init);
  try {
    return Response.json(route(new URL(url, location.href).pathname, init?.method ?? "GET"));
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status) return Response.json({ error: (e as Error).message, code: "cloud_agent" }, { status });
    return new Response("", { status: 503 });
  }
};
localStorage.setItem(STORAGE_REFRESH, "mock");
localStorage.setItem(STORAGE_CA_ACCOUNT, ACCOUNTS[0]!.id);

const SPACE = { id: "s1", title: "云 Agent", panels: [{ items: [{ type: "cloud_agent" }] }] } as unknown as SpaceWithState;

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
