import { NOTIFY_ALL_SETTING, PATH_AVATAR, PATH_CHATS, PATH_FAVORITES, PATH_ME_NOTIFY, PATH_SETTINGS, type ChatMeta, type RoomMember } from "@hx-aioa/protocol";
import { lazy, Suspense, useEffect, useState } from "react";
import { chats } from "../../core/chats";
import { PATH_PROJECTS } from "../../core/projects-const";
import { projects } from "../../core/projects";
import { MOCK_BOTS, MOCK_CHATS, MOCK_NOW, MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { Conversation } from "../Conversation";
import { InspectorPane } from "../Inspector";
import InfoPage from "./info/InfoPage";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";

// ?mock=notify (#349 验收截图): 会话 + 右栏。参数 ch=<群> (默认 1105, 跟随免打扰的域 "发布"), open=notify|invite 换成群信息页的聊天设置 / 邀请子页并打开对应菜单,
// as=member 用子号看, page=me 看 我 → 通知。
const Notify = lazy(() => import("../me/Notify"));
const q = new URLSearchParams(location.search);
const CH = q.get("ch") ?? "1105";
const OPEN = q.get("open");
const ME = q.get("as") === "member" ? MOCK_USERS[1]! : MOCK_USERS[0]!;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const MENU_DELAY_MS = 600;
const CHAT_SEG = "/chats/";

// 1105 去掉显式设置, 演示 "跟随域"; 截图的群由我建 (群主), 才看得到 "允许外接读取"
const follow = ({ notify: _, ...rest }: ChatMeta): ChatMeta => rest;
const CHATS: ChatMeta[] = MOCK_CHATS.map((c) => {
  const base = c.channel === "1105" ? follow(c) : c;
  return c.channel === CH && c.kind !== "dm" ? { ...base, role: ME.role === "owner" ? "owner" : "member" } : base;
});
const MEMBERS: RoomMember[] = MOCK_USERS.slice(0, 6).map((u, i) => ({ id: u.id, name: u.name, display: u.display, role: i === 0 ? "owner" : "member", joined: MOCK_NOW, avatar: u.avatar }));

mockApi(ME, (path, init) => {
  if (path === PATH_CHATS) return { chats: CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_SETTINGS) return { settings: { [NOTIFY_ALL_SETTING]: false } };
  if (path === PATH_FAVORITES) return { favorites: [] };
  if (path === PATH_ME_NOTIFY) return JSON.parse(String(init?.body ?? "{}"));
  if (path.startsWith(AVATAR_BASE)) {
    const id = decodeURIComponent(path.slice(AVATAR_BASE.length));
    return mockAvatar(id);
  }
  const at = path.indexOf(CHAT_SEG);
  if (at < 0) return undefined;
  const tail = path.slice(at + CHAT_SEG.length).split("/").slice(1).join("/");
  if (tail === "members") return { members: MEMBERS };
  if (tail === "presence") return { online: [MOCK_USERS[1]!.id, MOCK_USERS[2]!.id], seen: {} };
  if (tail === "ctx") return { bots: MOCK_BOTS };
  if (tail === "messages") return { messages: [], head: 0 };
  return undefined;
});

const MARKS: Record<string, string> = { notify: "[data-notify-menu]", invite: "[data-invite-spaces]" };

function Page() {
  useEffect(() => {
    const mark = OPEN ? MARKS[OPEN] : undefined;
    if (!mark) return;
    const t = setTimeout(() => {
      const el = document.querySelector(mark);
      el?.scrollIntoView({ block: "center" });
      el?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    }, MENU_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  if (q.get("page") === "me") {
    return (
      <div className="mx-auto w-[640px] p-6">
        <Suspense fallback={null}>
          <Notify />
        </Suspense>
      </div>
    );
  }
  return (
    <div className="flex h-screen">
      <div className="min-w-0 flex-1">
        {OPEN ? <InfoPage channel={CH} page={OPEN === "invite" ? "invite" : "settings"} /> : <Conversation channel={CH} narrow={false} pane onPane={() => undefined} />}
      </div>
      <InspectorPane channel={CH} onClose={() => undefined} />
    </div>
  );
}

export default function NotifyHarness() {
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
