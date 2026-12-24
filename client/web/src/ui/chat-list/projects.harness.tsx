import { PATH_AVATAR, PATH_CHATS, PATH_SETTINGS, dmChannel, type ChatMeta, type Envelope, type ProgressCard } from "@hx-aioa/protocol";
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from "@hx/ui/ui/sidebar";
import { useEffect, useState } from "react";
import TOPICS_FX from "../../../../../protocol/fixtures/topic-agents/cases.json";
import { chats } from "../../core/chats";
import { ctx } from "../../core/ctx";
import { link } from "../../core/link";
import { PATH_PROJECTS, PATH_STARS } from "../../core/projects-const";
import { MOCK_CHATS, MOCK_ME, MOCK_NOW, MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { projects } from "../../core/projects";
import { ChatList } from "../ChatList";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { ProjectTree } from "../shell/ProjectTree";
import { Recent } from "../shell/Recent";
import { presence } from "../../core/presence";

// ?mock=projects: 项目切换与项目内列表 (#347 验收截图)。&enter=<项目 id> 进入哪个项目 (默认产品组), &open=switch 打开切换弹层,
// &menu=<群号> 或 &menu=d:<域 id> / &menu=p:<项目 id> 打开右键菜单, &sub=1 再展开其中的 "提醒" 子菜单; &side=icon 侧栏收成图标栏 (页头变回切换弹层), &more=1 展开每个工作区的 "更多"
const params = new URLSearchParams(location.search);
const ENTER = params.get("enter") ?? "j:product";
const OPEN_DELAY_MS = 600;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const MESSAGES = /\/chats\/([^/]+)\/messages$/;
const MIN = 60_000;

// 每个群几条别人发的未读 (第一条可带 @ 我); 读到的位置为 0
const UNREAD: Record<string, { n: number; text: string; from: string; at?: boolean }> = {
  "1001": { n: 2, text: "下周一评审 v2 需求, 大家先看文档", from: "u_lw" },
  "1002": { n: 1, text: "整理了三家竞品的定价", from: "u_xh" },
  "1004": { n: 1, text: "周会改到周四下午", from: "u_wl" },
  "1101": { n: 3, text: "@恒心 新的切换器看一下", from: "u_xm", at: true },
  "1103": { n: 1, text: "迁移脚本跑完了", from: "u_aj" },
  "1104": { n: 4, text: "慢查询告警又来了", from: "u_cc" },
  "1105": { n: 2, text: "v1.8 今晚发版", from: "u_zy" },
  [dmChannel(MOCK_ME, "u_xm")]: { n: 1, text: "晚上一起吃饭?", from: "u_xm", at: true },
};
const READ_TEXT: Record<string, string> = { "1003": "首页视觉稿 v3 已更新", "1301": "买牛奶", "1302": "第 3 章读完", "1401": "临时讨论一下", [dmChannel(MOCK_ME, "u_xh")]: "好的, 明天见" };
// &wsicon=<图标名> / &picon=<图标名> 给能管理的工作区 / 项目一个自选图标, 看自选与默认头像两种
const WS_ICON = params.get("wsicon");
const P_ICON = params.get("picon");
const VIEW = {
  ...MOCK_PROJECTS,
  workspaces: MOCK_PROJECTS.workspaces.map((w) => (WS_ICON && w.manage ? { ...w, icon: WS_ICON } : w)),
  projects: MOCK_PROJECTS.projects.map((p) => (P_ICON && p.manage ? { ...p, icon: P_ICON } : p)),
};
const nameOf = (id: string) => MOCK_USERS.find((u) => u.id === id)?.display ?? id;

let seq = 0;
const msg = (channel: string, text: string, from: string, ago: number, at = false): Envelope => ({
  id: `m${++seq}`,
  seq,
  ts: MOCK_NOW - ago * MIN,
  kind: "event",
  priority: "happening",
  channel,
  source: { type: "user", id: from, name: nameOf(from) },
  by: from,
  ...(at ? { mentions: [MOCK_ME] } : {}),
  data: { title: text, severity: "info" },
});
const THREADS = new Map<string, Envelope[]>();
MOCK_CHATS.forEach((c, i) => {
  const u = UNREAD[c.channel];
  const items = [msg(c.channel, READ_TEXT[c.channel] ?? "好的", MOCK_ME, 300 + i * 7)];
  if (u) for (let k = u.n - 1; k >= 0; k--) items.push(msg(c.channel, k ? `${u.text} (${k})` : u.text, u.from, 5 + i * 9 + k, u.at && k === 0));
  THREADS.set(c.channel, items);
});
// &topics=1 (#861): 群 1101 (配 &enter=j:dev) 里两个议题的进度卡加一个正在回群里 @ 的桥接 Agent, 侧栏议题树展开; &agent=1 再点开第一个 Agent 的临时对话
const TOPIC_CH = "1101";
const TOPIC_BOTS = [
  { id: "ctx:g_codex", name: "Codex", label: "Codex", kind: "local", product: "codex", issuer: { id: MOCK_ME, name: "恒心" }, canMention: true, joined: true, mode: "readwrite" },
  { id: "ctx:g_claude", name: "Claude", label: "Claude", kind: "local", product: "claude", issuer: { id: MOCK_ME, name: "恒心" }, canMention: true, joined: true, mode: "readwrite" },
  { id: "ctx:g_hark", name: "Hark", label: "Hark", kind: "cloud-user", product: "hark", issuer: { id: MOCK_ME, name: "恒心" }, canMention: false, joined: true, mode: "readonly" },
  { id: "ctx:g_muse", name: "Muse", label: "Muse", kind: "cloud-user", product: "muse", issuer: { id: MOCK_ME, name: "恒心" }, canMention: true, joined: true, mode: "bridge" },
] as const;
if (params.get("topics")) {
  const fx = (TOPICS_FX as unknown as { msgs: { id: string; seq: number; source: string; card: ProgressCard }[]; now: number }[])[0]!;
  const shift = Date.now() - fx.now;
  for (const m of [...fx.msgs].sort((a, b) => a.seq - b.seq)) {
    const card = { ...m.card, at: m.card.at + shift };
    const base = msg(TOPIC_CH, "进度卡", MOCK_ME, 1);
    THREADS.get(TOPIC_CH)!.push({ ...base, id: m.id, source: { type: "ctx", id: m.source, name: m.card.agent }, data: { title: "进度卡", severity: "info", progress: card } } as Envelope);
  }
}
const READ = new Map(MOCK_CHATS.map((c) => [c.channel, THREADS.get(c.channel)![0]!.seq]));
const CHATS: ChatMeta[] = MOCK_CHATS.map((c) => ({ ...c, read: READ.get(c.channel) }));

mockApi(MOCK_USERS[0]!, (path, init) => {
  if (path === PATH_PROJECTS) return VIEW;
  if (path === PATH_CHATS) return { chats: CHATS };
  if (path === PATH_SETTINGS) return { settings: { chatTags: { 重要: ["1001", "1101", "1104"] } } };
  if (path === PATH_STARS) return { stars: JSON.parse(String(init?.body ?? "{}")).stars ?? [] };
  const m = MESSAGES.exec(path);
  if (m) return { messages: THREADS.get(decodeURIComponent(m[1]!)) ?? [], head: seq };
  if (path.startsWith(AVATAR_BASE)) {
    const id = decodeURIComponent(path.slice(AVATAR_BASE.length));
    const c = MOCK_CHATS.find((x) => x.avatar === id);
    return mockAvatar(id);
  }
  if (init?.method === "PUT" || init?.method === "PATCH") return {};
  return undefined;
});

async function boot(): Promise<void> {
  await mockSignIn();
  chats.attach();
  projects.attach();
  await projects.reload();
  projects.enter(ENTER);
  localStorage.setItem("aioa.chatList.open", JSON.stringify(MOCK_PROJECTS.projects.flatMap((p) => p.domains.map((d) => d.id))));
  localStorage.setItem("aioa.nav.topics.open", JSON.stringify(params.get("topics") ? [TOPIC_CH] : []));
  localStorage.setItem("aioa.nav.ws.more", JSON.stringify(params.get("more") ? MOCK_PROJECTS.workspaces.map((w) => w.id) : []));
  await chats.loadChats();
  await Promise.all(CHATS.map((c) => chats.loadThread(c.channel)));
  for (const items of THREADS.values()) link.frames.emit({ t: "ev", ev: items[items.length - 1] });
  if (params.get("topics")) {
    presence.attach();
    ctx.seedBots(TOPIC_CH, TOPIC_BOTS as unknown as Parameters<typeof ctx.seedBots>[1]);
    link.frames.emit({ t: "presence", channel: TOPIC_CH, listening: [], typing: [{ id: "ctx:g_muse", name: "Muse", work: { state: "working", live: "正在执行 pnpm -C client/web build" } }] });
  }
}

// 截图要弹层或菜单开着: 等列表画好后模拟一次点按 / 右键
function openForShot(): void {
  const menu = params.get("menu");
  if (params.get("agent")) document.querySelector<HTMLElement>("[data-topic-agent]")?.click();
  if (params.get("open") === "switch") document.querySelector<HTMLElement>("[aria-label='切换项目']")?.click();
  if (!menu) return;
  const el = document.querySelector<HTMLElement>(menu.startsWith("p:") ? `[data-project='${menu.slice(2)}'] button` : menu.startsWith("d:") ? `[data-domain='${menu.slice(2)}'] button` : `[data-chat='${menu}'] a`);
  const r = el?.getBoundingClientRect();
  if (!el || !r) return;
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: r.left + 60, clientY: r.top + r.height / 2 }));
  if (!params.get("sub")) return;
  setTimeout(() => {
    const item = [...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((x) => x.textContent?.startsWith("提醒"));
    item?.focus();
    item?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  }, OPEN_DELAY_MS / 2);
}

export default function ProjectsHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(openForShot, OPEN_DELAY_MS);
    return () => clearTimeout(t);
  }, [ready]);
  if (!ready) return null;
  return (
    <SidebarProvider className="h-dvh min-h-0" defaultOpen={params.get("side") !== "icon"}>
      <Sidebar collapsible="icon">
        <SidebarContent>
          <ProjectTree />
          <Recent />
        </SidebarContent>
      </Sidebar>
      <SidebarInset className="flex min-h-0 flex-row">
        <div className="w-80 shrink-0 border-r border-border">
          <ChatList active={null} />
        </div>
        <div className="grid flex-1 place-items-center text-sm text-muted-foreground">选一个会话</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
