import { NOTIFY_ALL_SETTING, PATH_AVATAR, PATH_CHATS, PATH_FAVORITES, PATH_SETTINGS, type Envelope } from "@hx-aioa/protocol";
import { Sidebar, SidebarContent, SidebarGroup, SidebarMenu, SidebarProvider } from "@hx/ui/ui/sidebar";
import { useEffect, useState } from "react";
import { chats } from "../../core/chats";
import { feed } from "../../core/feed";
import { link } from "../../core/link";
import { presence } from "../../core/presence";
import { PATH_PROJECTS } from "../../core/projects-const";
import { projects } from "../../core/projects";
import { MOCK_CHATS, MOCK_ME, MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { InboxItem, StatusPair } from "./SidebarFly";

// ?mock=sidebar-sync (#17754): 侧栏 收件箱 / 需要我 / 进行中 不刷新就跟上。按顺序推 4 帧, 右边写每步之后该显示几:
// &step=<n> 只推前 n 帧 (截图用), 不写推完全部。
// 1) 安卓端 @我; 2) 同群又来一条别人的 (群没打开过); 3) Web 端一个 Agent 开始工作; 4) 断线重连, 服务端补的在线状态里没有 Web 端 (Agent 断线期间已停)
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const STEP_MS = 500;
const STOP = Number(new URLSearchParams(location.search).get("step") ?? 4);
const ME = MOCK_USERS[0]!;
const AGENT = { id: "ctx:ctx_mock", name: "前端开发-衡晞" };

mockApi(ME, (path) => {
  if (path === PATH_CHATS) return { chats: MOCK_CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_SETTINGS) return { settings: { [NOTIFY_ALL_SETTING]: false } };
  if (path === PATH_FAVORITES) return { favorites: [] };
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path.endsWith("/messages")) return { messages: [], head: 0 };
  if (path.endsWith("/members")) return { members: [] };
  return undefined;
});

let seq = 200;
const ev = (channel: string, by: string, title: string, mentions?: string[]): Envelope => {
  const u = MOCK_USERS.find((x) => x.id === by)!;
  seq++;
  return { id: `ss${seq}`, seq, ts: Date.now(), kind: "event", channel, priority: "happening", by, source: { type: "user", id: `user:${by}`, name: u.display }, data: { title, severity: "info" }, ...(mentions ? { mentions } : {}) } as Envelope;
};

const STEPS: { what: string; want: string; frame: () => Record<string, unknown> }[] = [
  { what: "安卓端: @恒心 侧栏提示帮忙看下", want: "收件箱 1, 需要我 1", frame: () => ({ t: "ev", ev: ev("1102", "u_xm", "@恒心 侧栏提示帮忙看下", [MOCK_ME]) }) },
  { what: "安卓端: 又来一条别人的 (群没打开过)", want: "收件箱 1, 需要我 1 (@我还没读)", frame: () => ({ t: "ev", ev: ev("1102", "u_aj", "我也看到了, 刷新才出来") }) },
  { what: "Web 端: 前端开发-衡晞 开始工作", want: "进行中 1", frame: () => ({ t: "presence", channel: "1101", listening: [], typing: [{ ...AGENT, work: { state: "working" } }] }) },
  { what: "断线重连: 服务端补帧里没有 Web 端 (Agent 已停)", want: "进行中 0", frame: () => ({ t: "welcome", head: seq, v: 1, now: Date.now(), role: "client" }) },
];

let started = false;

export default function SidebarSyncHarness() {
  const [ready, setReady] = useState(false);
  const [done, setDone] = useState(0);
  useEffect(() => {
    // 开发模式 StrictMode 会把 effect 跑两遍, 帧只推一遍
    if (started) return;
    started = true;
    void mockSignIn().then(async () => {
      chats.attach();
      projects.attach();
      presence.attach();
      feed.attach();
      await chats.loadChats();
      setReady(true);
      STEPS.slice(0, STOP).forEach((s, i) =>
        setTimeout(() => {
          link.frames.emit(s.frame() as never);
          setDone(i + 1);
        }, STEP_MS * (i + 1)),
      );
    });
  }, []);
  return (
    <SidebarProvider className="h-screen bg-background">
      <Sidebar collapsible="none" className="w-72 border-r">
        <SidebarContent>
          <SidebarGroup>{ready && <StatusPair />}</SidebarGroup>
          <SidebarGroup>
            <SidebarMenu>{ready && <InboxItem />}</SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <ol className="flex flex-col gap-3 p-6 text-sm" data-steps={done}>
        {STEPS.map((s, i) => (
          <li key={s.what} className={i < done ? "text-foreground" : "text-muted-foreground"}>
            <div className="font-medium">
              {i + 1}. {s.what}
            </div>
            <div>应显示: {s.want}</div>
          </li>
        ))}
      </ol>
    </SidebarProvider>
  );
}
