import { PATH_AVATAR, PATH_CHATS, PATH_FAVORITES, PATH_SETTINGS, type ChatMeta, type CtxChatBot, type RoomMember } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { chats } from "../../core/chats";
import { PATH_PROJECTS } from "../../core/projects-const";
import { projects } from "../../core/projects";
import { MOCK_CHATS, MOCK_NOW, MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { Conversation } from "../Conversation";
import { InspectorPane } from "../Inspector";
import InfoPage from "./info/InfoPage";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";

// ?mock=agents (#586 验收截图): 群里两个 Hark (恒心的 Hark, 小红的 Hark 2) 与小明的本地 Agent; 消息身份标按消息上盖的种类, 令牌已结束又没盖种类的旧消息写 Agent
// open=ext 右边换成 读这个群的 Agent, open=settings 换成群管理 (外接读取开关)
const q = new URLSearchParams(location.search);
const CH = "1101";
const OPEN = q.get("open");
const ME = MOCK_USERS[0]!;
const MIN = 60_000;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const CHAT_SEG = "/chats/";
const ctxSrc = (id: string, name: string, kind?: string) => ({ type: "ctx", id, name, ...(kind ? { kind } : {}) });

const BOTS: CtxChatBot[] = [
  { id: "ctx:ctx_hk1", name: "恒心的 Hark", label: "Hark", kind: "cloud-user", product: "hark", issuer: { id: ME.id, name: "恒心" }, canMention: true },
  { id: "ctx:ctx_hk2", name: "小红的 Hark 2", label: "Hark 2", kind: "cloud-user", product: "hark", issuer: { id: "u_xh", name: "小红" }, canMention: true },
  { id: "ctx:ctx_xm01", name: "小明的 Claude Code", label: "Claude Code", kind: "local", product: "claude", issuer: { id: "u_xm", name: "小明" }, canMention: true },
];
const CHATS: ChatMeta[] = MOCK_CHATS.map((c) => (c.channel === CH ? { ...c, role: "owner" } : c));
const MEMBERS: RoomMember[] = MOCK_USERS.slice(0, 6).map((u, i) => ({ id: u.id, name: u.name, display: u.display, role: i === 0 ? "owner" : "member", joined: MOCK_NOW, avatar: u.avatar }));
let seq = 200;
const ev = (source: { type: string; id: string; name: string; kind?: string }, title: string, at: number) => ({ id: `e${++seq}`, seq, ts: MOCK_NOW - at * MIN, kind: "event", channel: CH, priority: "happening", source, ...(source.type === "user" ? { by: source.id.slice(5) } : {}), data: { title, severity: "info" } });
const MESSAGES = [
  ev({ type: "user", id: "user:u_xh", name: "小红" }, "@恒心的 Hark 帮我把周报整理一下", 30),
  ev(ctxSrc("ctx:ctx_hk1", "恒心的 Hark", "cloud-user"), "周报草稿放群文件了, 改动按模块分了三段", 28),
  ev(ctxSrc("ctx:ctx_hk2", "小红的 Hark 2", "cloud-user"), "我补了数据部分的图表", 20),
  ev(ctxSrc("ctx:ctx_xm01", "小明的 Claude Code", "local"), "#230 的缓存键已改成按 lockfile 算", 12),
  ev(ctxSrc("ctx:ctx_old", "老周的助手"), "上周的构建日志我归档了 (这把令牌已结束)", 8),
];

mockApi(ME, (path) => {
  if (path === PATH_CHATS) return { chats: CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path === PATH_FAVORITES) return { favorites: [] };
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  const at = path.indexOf(CHAT_SEG);
  if (at < 0) return undefined;
  const tail = path.slice(at + CHAT_SEG.length).split("/").slice(1).join("/");
  if (tail === "members") return { members: MEMBERS };
  if (tail === "presence") return { online: [MOCK_USERS[1]!.id], seen: {} };
  if (tail === "ctx") return { bots: BOTS };
  if (tail === "messages") return { messages: MESSAGES, head: seq };
  return undefined;
});

function Page() {
  const page = OPEN === "ext" || OPEN === "settings" ? OPEN : null;
  return (
    <div className="flex h-screen">
      <div className="min-w-0 flex-1">
        <Conversation channel={CH} narrow={false} pane onPane={() => undefined} />
      </div>
      {page ? (
        <div className="w-[420px] border-l">
          <InfoPage channel={CH} page={page} />
        </div>
      ) : (
        <InspectorPane channel={CH} onClose={() => undefined} />
      )}
    </div>
  );
}

export default function AgentsHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void mockSignIn().then(async () => {
      chats.attach();
      projects.attach();
      await chats.loadChats();
      setReady(true);
    });
  }, []);
  return <div className="h-screen w-full bg-background">{ready && <Page />}</div>;
}
