import { PATH_AVATAR, PATH_CHATS, PATH_CTX_GRANTS, PATH_USERS, type CtxChatBot, type CtxGrant, type HxoaAgentWsRead } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { PATH_PROJECTS, PROJECTS_FRAME } from "../../../core/projects-const";
import { projects } from "../../../core/projects";
import { chats } from "../../../core/chats";
import { MOCK_CHATS, MOCK_ME, MOCK_NOW, MOCK_PROJECTS, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../../dev/harness";
import { BotManage } from "./BotManage";

// ?mock=bot-ws (#1692): 群资料里点调度方桥接进来的 Agent (没接网关账号), 管理弹层的 "工作区" 段给这把令牌补授; &ws=on 是已勾 hxoa-relay
const DAY = 86_400_000;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const ID = "ctx_a1b2";
const NAME = "存储开发-小汀";
const ON = new URLSearchParams(location.search).get("ws") === "on";
const TARGET = { gateway: "gw1", agentId: "a9" };
const grant: CtxGrant = { id: ID, name: NAME, uid: MOCK_ME, kind: "cloud-user", product: "hark", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], triggers: ["mention"], target: TARGET, prefix: "hxc_77aa", created: MOCK_NOW - DAY, expires: MOCK_NOW + 3 * DAY };
const bot: CtxChatBot = { id: `ctx:${ID}`, name: NAME, label: NAME, kind: "cloud-user", product: "hark", face: { product: "hark" }, issuer: { id: MOCK_ME, name: "主人" }, canMention: true, canEdit: true, joined: true, mode: "bridge", target: TARGET };
const cand = (host: string, conn: string, path: string) => ({ conn, host, ws: `${conn}-w`, name: path.split("/").pop()!, path, online: true });
const ws = (key: string, name: string, c: ReturnType<typeof cand>[], on: boolean, mapped = false) => ({ key, name, pick: c[0]!, candidates: c, on, mapped });
const keys = new Set(["github.com/hengxin666/hx-aioa", ...(ON ? ["github.com/hengxin666/hxoa"] : [])]);
const read = (): HxoaAgentWsRead => ({
  grants: [{ id: ID, name: NAME }],
  order: [
    { id: "h1", name: "VPS", online: true },
    { id: "h2", name: "hx-arch", online: true },
  ],
  workspaces: [
    ws("github.com/hengxin666/hx-aioa", "HX-AIOA", [cand("VPS", "h1", "/root/ws/HX-AIOA"), cand("hx-arch", "h2", "/home/loli/ws/HX-AIOA")], keys.has("github.com/hengxin666/hx-aioa")),
    ws("github.com/hengxin666/hxoa", "hxoa-relay", [cand("VPS", "h1", "/root/ws/hxoa")], keys.has("github.com/hengxin666/hxoa")),
    ws("github.com/hengxin666/hx-home", "HX-Home", [cand("hx-arch", "h2", "/home/loli/ws/HX-Home")], false, true),
  ],
  guide: `我给你授权了这些工作区:\n${[...keys].map((k) => `- ${k.split("/").pop()}`).join("\n")}\n\n用 \`hxaioa workspaces\` 拿最新列表与登录命令。`,
});

mockApi(MOCK_USERS[0]!, (path, init) => {
  const method = init?.method ?? "GET";
  if (path === PATH_USERS) return { users: MOCK_USERS };
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_CHATS) return { chats: MOCK_CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_CTX_GRANTS) return { grants: [grant] };
  if (path.endsWith(`/hxoa/grant-ws/${ID}`)) {
    if (method === "PUT") {
      keys.clear();
      for (const k of (JSON.parse(String(init?.body ?? "{}")) as { keys: string[] }).keys) keys.add(k);
    }
    return read();
  }
  if (path.endsWith("/hxoa")) return { conns: [{ id: "h1", name: "VPS", base: "http://127.0.0.1:7788", at: MOCK_NOW, kind: "hxoa", hello: { version: "1" } }] };
  if (path.includes("/cloud-agent/")) return { rev: "r0", ttl: 86_400, gateways: [] };
  return undefined;
});

export default function BotWsHarness() {
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      void mockSignIn().then(async (ok) => {
        projects.receive({ t: PROJECTS_FRAME, full: MOCK_PROJECTS });
        await chats.loadChats();
        setReady(ok);
      }),
    [],
  );
  return <div className="min-h-screen w-full bg-background">{ready && <BotManage channel="1001" bot={bot} onClose={() => undefined} />}</div>;
}
