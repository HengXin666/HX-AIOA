import { Toaster } from "@hx/ui/ui/sonner";
import { useEffect, useState } from "react";
import { refresh } from "../../core/auth";
import { chats } from "../../core/chats";
import { STORAGE_REFRESH } from "../../core/constants";
import { Conversation } from "../Conversation";

// 只在 vite dev 且地址带 ?chatmock 时由 main.tsx 加载: 不登录, 用内存假数据看群聊页 (截图自检, 与 ?camock 的云 Agent 对话对照), 生产包里剔除
const NOW = Date.now();
const MIN = 60_000;
const CH = "dev-room";
const ME = { id: "u1", name: "hx", display: "HX", role: "owner" };
const src = (id: string, name: string) => ({ id, name });
let seq = 100;
const ev = (who: { id: string; name: string }, title: string, at: number, extra: Record<string, unknown> = {}) => ({
  id: `e${++seq}`,
  seq,
  ts: NOW - at * MIN,
  kind: "event",
  channel: CH,
  priority: "happening",
  source: who,
  ...(who.id === "user:u1" ? { by: "u1" } : who.id === "user:u2" ? { by: "u2" } : {}),
  data: { title, severity: "info" },
  ...extra,
});
const me = src("user:u1", "HX");
const lin = src("user:u2", "林");
const bot = src("agent:k1", "构建机器人");
const MESSAGES = [
  ev(lin, "今晚把云 Agent 页对齐群聊吧", 40),
  ev(lin, "交互照群聊来, 引用 / 多选 / 转发都要有", 39),
  ev(me, "好, 我先把消息行和输入框抽成公共组件", 30),
  ev(bot, "构建 #258 通过 · 用时 3 分 12 秒\nhttps://github.com/HengXin666/HX-AIOA/actions", 20),
  ev(lin, "@HX 截图发群里看看", 8, { mentions: ["u1"] }),
  ev(me, "收到, 暗色 1440 宽各一张", 6, { reply: { seq: 105, id: "e105", src: "林", text: "@HX 截图发群里看看" } }),
  ev(me, "转发一下构建结果", 5, { fwd: { src: "构建机器人", ts: NOW - 20 * MIN } }),
];

function route(path: string): unknown {
  if (path.endsWith("/auth/refresh")) return { access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: ME };
  if (path.endsWith("/chats")) return { chats: [{ channel: CH, title: "AIOA 开发群", members: 3, read: 999, updated: NOW, agents: [{ keyId: "k1", sourceId: "agent:k1", name: "构建机器人" }] }] };
  if (path.includes("/messages")) return { messages: MESSAGES, head: seq };
  if (path.includes("/members")) return { members: [] };
  if (path.endsWith("/senders")) return { senders: [] };
  throw Object.assign(new Error("not mocked"), { status: 404 });
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return real(input, init);
  try {
    return Response.json(route(new URL(url, location.href).pathname));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 503 });
  }
};
localStorage.setItem(STORAGE_REFRESH, "mock");

export default function ChatHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void refresh()
      .then(() => chats.loadChats())
      .then(() => setReady(true));
  }, []);
  return (
    <div className="flex h-dvh w-full">
      <div className="min-w-0 flex-1">{ready && <Conversation channel={CH} narrow={false} pane={false} onPane={() => undefined} />}</div>
      <Toaster />
    </div>
  );
}
