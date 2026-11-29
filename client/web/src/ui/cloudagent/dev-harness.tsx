import type { SpaceWithState } from "@hx-aioa/protocol";
import { Toaster } from "@hx/ui/ui/sonner";
import { STORAGE_REFRESH } from "../../core/constants";
import { STORAGE_CA_ACCOUNT } from "./constants";
import { CloudAgentSpace } from "./CloudAgentSpace";

// 只在 vite dev 且地址带 ?camock 时由 main.tsx 加载: 不登录, 用内存假数据看云 Agent 整页 (截图自检用), 生产包里剔除
const NOW = Date.now();
const MIN = 60_000;
const GW = "abcd1234";
const ACCOUNTS = [
  { id: "acc_1", email: "hengxin@example.com", name: "主力号", status: "online", groupId: "g1", pinned: true, lastActivityAt: NOW - 2 * MIN, botId: "bot1", sessionTitle: "插件重构", busy: true, activity: "正在思考: 拆分侧栏组件" },
  { id: "acc_2", email: "writer@example.com", name: "写作", status: "online", groupId: "g1", lastActivityAt: NOW - 50 * MIN, botId: "bot2", sessionTitle: "周报", avatarColor: "violet" },
  { id: "acc_3", email: "lab@example.com", name: "lab@example.com", status: "offline", groupId: "ungrouped" },
];
const QUOTA: Record<string, unknown> = {
  acc_1: { accountId: "acc_1", meters: [{ id: "daily", label: "今日额度", used: 620_000, limit: 1_000_000, unit: "token", percent: 62, resetAt: NOW + 5 * 60 * MIN }, { id: "pool", label: "周期额度", used: 3_100_000, limit: 20_000_000, unit: "token", percent: 16 }] },
  acc_2: { accountId: "acc_2", meters: [{ id: "daily", label: "今日额度", used: 930_000, limit: 1_000_000, unit: "token", percent: 93 }] },
  acc_3: { accountId: "acc_3", meters: [], error: "账号未登录" },
};
const PROJECTS = [
  { id: "c_main", kind: "main", title: "" },
  { id: "p_1", kind: "project", title: "插件重构" },
  { id: "p_2", kind: "project", title: "周报" },
];
const MESSAGES = [
  { id: "m1", role: "user", text: "帮我把云 Agent 页按账号重构一下", blocks: [], createdAt: NOW - 12 * MIN },
  { id: "m2", role: "assistant", text: "好的, 先看接口:\n\n- 账号列表带邮箱\n- 单账号额度\n- 项目对话", blocks: [{ type: "markdown", text: "好的, 先看接口:\n\n- 账号列表带邮箱\n- 单账号额度\n- 项目对话" }, { type: "tool", name: "read_file", status: "done", summary: "src/main/web/restApi.ts" }], createdAt: NOW - 11 * MIN },
  { id: "m3", role: "user", text: "额度够不够跑完?", blocks: [], createdAt: NOW - 3 * MIN },
  { id: "m4", role: "assistant", text: "", blocks: [{ type: "error", text: "上游超时, 已重试 3 次" }], createdAt: NOW - 2 * MIN },
];
const RUNS = [
  { messageId: "m9", accountId: "acc_1", projectId: "c_main", text: "继续把安卓端也改了", at: NOW - MIN, status: "running" },
  { messageId: "m3", accountId: "acc_1", projectId: "c_main", text: "额度够不够跑完?", at: NOW - 3 * MIN, status: "error", error: "上游超时", doneAt: NOW - 2 * MIN },
  { messageId: "m7", accountId: "acc_2", projectId: "p_2", text: "写本周周报", at: NOW - 40 * MIN, status: "done", doneAt: NOW - 38 * MIN },
];

function route(path: string, method: string): unknown {
  if (path.endsWith("/auth/refresh")) return { access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: { id: "u1", name: "hx", display: "HX" } };
  const p = path.replace(/^.*\/cloud-agent/, "");
  if (p === "/gateways") return { gateways: [{ id: GW, name: "VPS", base: "https://botark.example.com", at: NOW, notify: { enabled: true, id: "wh_1" } }] };
  if (p.endsWith("/accounts")) return { groups: [{ id: "g1", name: "工作" }, { id: "g2", name: "备用" }, { id: "ungrouped", name: "未分组" }], accounts: ACCOUNTS };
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
  } catch {
    return new Response("", { status: 503 });
  }
};
localStorage.setItem(STORAGE_REFRESH, "mock");
localStorage.setItem(STORAGE_CA_ACCOUNT, ACCOUNTS[0]!.id);

const SPACE = { id: "s1", title: "云 Agent", panels: [{ items: [{ type: "cloud_agent" }] }] } as unknown as SpaceWithState;

export default function CloudAgentHarness() {
  return (
    <div className="flex h-dvh w-full">
      <CloudAgentSpace space={SPACE} />
      <Toaster />
    </div>
  );
}
