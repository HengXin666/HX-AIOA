import { CTX_BRIDGE_TIMEOUT_MS, PATH_AVATAR, PATH_CHATS, PATH_SETTINGS, topicCardKey, type ChatMeta, type Topic } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { setPane } from "../../../app/hooks";
import { chats } from "../../../core/chats";
import { link } from "../../../core/link";
import { presence } from "../../../core/presence";
import { projects } from "../../../core/projects";
import { MOCK_ME, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../../dev/harness";
import { adminRoute } from "../../project/admin-mock";
import { Shell } from "../../Shell";
import { setChatInfoLook, CHAT_INFO_LOOKS, CHAT_INFO_LOOK_TEXT, useChatInfoLook, type ChatInfoLook } from "./look";
import { KitSegment } from "../../kit";
import { InfoLookPreview } from "./InfoLookPreview";

// ?mock=ui25810 (#25810 效果图): 整个外壳 (真 Shell + 真 Conversation + HX-UI) 打开复刻总群 #25802 截图的群: UI/UX产研大群, 4 人, 6 个在读 Agent (一个只在议题),
// 4 张 NeKo-PM 开的已结议题卡 (结论原文取自截图可见部分), 1 张进行中议题卡, 8 个 Agent 工作中, 2 个出错 (原因原文取自截图)。
// &look=now 线上现状 (对照基线) | card 卡片 (推荐, 默认) | compact 紧凑 | full 完整; &fails=0 无出错 (正常态); &open=errors 出错面板展开; &settings 右下角打开 外观 → 群聊信息 设置与预览
const params = new URLSearchParams(location.search);
const CH = "1001";
const MIN = 60_000;
const NOW = Date.now();
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const REPO = { url: "https://github.com/HengXin666/HX-AIOA", from: "hxoa", ws: "HX-AIOA", level: "project" } as const;
const NEKO = { id: "ctx:ctx_neko", name: "NeKo-PM" };
const HX = { id: MOCK_ME, name: "Heng_Xin" };
const bot = (id: string, name: string, kind: string, topic?: number) => ({ id: `ctx:${id}`, name, label: name, kind, face: {}, issuer: HX, canMention: true, joined: true, mode: "bridge", ...(topic ? { topic } : {}) });
const BOTS = [
  bot("ctx_xx", "服务端开发-小享", "cloud-user", 23241),
  bot("ctx_u11", "统一agent开发-11", "cloud-user"),
  bot("ctx_xun", "服务端开发-小寻", "cloud-user"),
  bot("ctx_xb", "量化开发-小比", "cloud-user"),
  bot("ctx_gun", "前端开发-小滚", "cloud-user"),
  { ...bot("ctx_neko", "NeKo-PM", "local"), mode: "readwrite" },
];
const MEMBERS = [
  { id: MOCK_ME, name: "hengxin", display: "Heng_Xin", role: "owner" },
  { id: "u_xm", name: "xiaoxi", display: "小汐", role: "member" },
  { id: "u_xh", name: "xiaosuo", display: "小索", role: "member" },
  { id: "u_lw", name: "xiaoling", display: "小澪", role: "admin" },
];
const pr = (n: number, state: "merged" | "open" | "closed" = "merged") => ({ kind: "pr" as const, url: `${REPO.url}/pull/${n}`, state });
const issue = (n: number, state: "open" | "closed" = "closed") => ({ kind: "issue" as const, url: `${REPO.url}/issues/${n}`, state });
const who = (id: string, name: string, agent = false) => ({ id, name, ...(agent ? { agent: true } : { uid: id.replace("user:", "") }) });
const P = [who(NEKO.id, NEKO.name, true), who(`user:${MOCK_ME}`, "Heng_Xin"), who("ctx:ctx_xx", "服务端开发-小享", true), who("ctx:ctx_gun", "前端开发-小滚", true), who("ctx:ctx_xun", "服务端开发-小寻", true), who("user:u_xm", "小汐")];
let seq = 25400;
type T = Omit<Topic, "id" | "room" | "by" | "at" | "collected"> & { headline?: string; people: ReturnType<typeof who>[]; peopleMore?: number };
const TOPICS: (T & { ago: number })[] = [
  {
    ago: 78, title: "无人工作自动提醒+额度未知根治+议题自动结单", status: "done", count: 58, people: P.slice(0, 4), peopleMore: 6, last: NOW - 78 * MIN,
    card: { goal: "无人工作时自动提醒, 根治额度未知, 议题自动结单", conclusion: "已完成: 额度未知 664/697→152/697，pool/--pick 可选 1→397 人（PR #1817 门禁全绿合入部署，小享 #25425 实证；大头是整份/quota恢复，#1817治退避+队首堵塞把1", refs: [] },
    links: [pr(1817)],
  },
  {
    ago: 66, title: "网关插件列表滚动修复", status: "done", count: 10, people: [P[0]!, P[3]!, P[1]!, P[5]!], peopleMore: 1, last: NOW - 50 * MIN,
    card: { goal: "网关插件列表滚不动", conclusion: "已完成: 前端开发-小滚核实 PR #1754 已合入 main、部署绿、线上包已带修复，调度统计/派活没接成/回执监听都在弹窗自己区域里滚，安卓扫过没同病，前后对照图已补", refs: [] },
    links: [pr(1754)],
  },
  {
    ago: 53, title: "聊天消息换行丢失·长消息挤成一坨", status: "done", count: 5, people: [P[0]!, P[1]!, P[4]!], last: NOW - 38 * MIN,
    card: { goal: "聊天消息单换行丢失", conclusion: "已完成: issue#1822/PR#1823合入部署,根因Web Markdown渲染吞段内单换行,五处同病一起修安卓正常;线上单换行实发验证MuseFlash#25534回原话#25426,前后对", refs: [] },
    links: [issue(1822), pr(1823)],
  },
  {
    ago: 20, title: "连不上工作区·取消重开根治·存量旧接入强制/改走 hxaioa", status: "done", count: 12, people: [P[0]!, P[5]!], last: NOW - 5 * MIN,
    card: { goal: "连不上工作区", conclusion: "已完成: PR#1824/#1829合入部署,议题开着/群级都能取消重开;小汐/小索真取消重开带工作区1分钟内报到(拒装hxaioa是策略拒接非连不上,推分支实证此前小澪#1819/小", refs: [] },
    links: [pr(1824), pr(1829)],
  },
  {
    ago: 4, title: "高优UI·群头/议题卡/状态条去废话", status: "open", count: 9, people: [P[0]!, P[1]!], last: NOW - 1 * MIN,
    card: { goal: "截图五处逐处治, 出贴近线上的可交互效果图给 Heng_Xin 决策", now: "效果图与对照表已出, 等 Heng_Xin 点头再实现", refs: [] },
    links: [issue(1846, "open")],
  },
];
const MESSAGES = TOPICS.map((t) => {
  const id = ++seq;
  const topic = { ...t, id, room: CH, by: NEKO.id, at: NOW - (t.ago + 30) * MIN, collected: [] } as unknown as Topic;
  return { id: `e${id}`, seq: id, ts: NOW - t.ago * MIN, kind: "event", channel: CH, priority: "happening", source: NEKO, dedupeKey: topicCardKey(id), data: { title: `议题: ${t.title}`, severity: "info", topic } };
});
const TOPIC_LIST = MESSAGES.map((m) => m.data.topic);

mockApi({ ...MOCK_USERS[0]!, display: "Heng_Xin" }, (path, init, url) => {
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path === `/api/v1/chats/${CH}/ctx` || path.endsWith(`/chats/${CH}/ctx`)) return { bots: BOTS, polls: [], featured: [], templates: [] };
  if (path.includes(`/chats/${CH}/messages`)) return { messages: MESSAGES, head: seq };
  if (path.includes(`/chats/${CH}/members`)) return { members: MEMBERS.map((u) => ({ ...u, joined: NOW - 86_400_000 })) };
  if (path.endsWith(`/chats/${CH}/topics`)) return { topics: TOPIC_LIST, hidden: 0 };
  const tm = new RegExp(`/chats/${CH}/topics/(\\d+)$`).exec(path);
  if (tm) return { topic: TOPIC_LIST.find((t) => t.id === Number(tm[1])), messages: [], edits: [] };
  const r = adminRoute(path, init, url);
  if (path === PATH_CHATS && r) return { chats: (r as { chats: ChatMeta[] }).chats.map((c) => (c.channel === CH ? { ...c, title: "UI/UX产研大群", members: 4, role: "owner", repoInherit: REPO } : c)) };
  if (r === undefined && (init?.method === "PUT" || init?.method === "PATCH")) return {};
  return r;
});

const FAIL_REASON = "@ 后 5 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关";
async function boot(): Promise<void> {
  setPane(false);
  await mockSignIn();
  chats.attach();
  projects.attach();
  await projects.reload();
  projects.enter("j:product");
  await chats.loadChats().catch(() => undefined);
  location.hash = `#/chat/${CH}`;
  presence.attach();
  const due = Date.now() + CTX_BRIDGE_TIMEOUT_MS;
  const w = (id: string, name: string, live: string) => ({ id, name, until: due, work: { state: "working" as const, due, live, at: Date.now() - 60_000 } });
  const f = (id: string, name: string, ago: number) => ({ id, name, until: Date.now() + 600_000, work: { state: "failed" as const, reason: FAIL_REASON, at: Date.now() - ago * MIN } });
  link.frames.emit({
    t: "presence", channel: CH, listening: [],
    typing: [
      w("ctx:ctx_xx", "服务端开发-小享", "正在执行 pnpm test"), w("ctx:ctx_u11", "统一agent开发-11", "正在写回复"), w("ctx:ctx_gun", "前端开发-小滚", "正在截图对照"), w("ctx:ctx_neko", "NeKo-PM", "正在巡检议题"),
      w("ctx:ctx_a5", "调度统计-小渚", "正在跑统计"), w("ctx:ctx_a6", "安卓开发-小宁", "正在跑 CI"), w("ctx:ctx_a7", "测试-小测", "正在回归"), w("ctx:ctx_a8", "文档-小文", "正在写变更说明"),
      ...(params.get("fails") === "0" ? [] : [f("ctx:ctx_xb", "量化开发-小比", 3), f("ctx:ctx_xun", "服务端开发-小寻", 2)]),
    ],
  });
}

function Settings() {
  const look = useChatInfoLook();
  const v = look === "now" ? "card" : look;
  return (
    <div className="fixed right-4 bottom-24 z-50 flex w-[26rem] flex-col gap-3 rounded-xl border border-sem-border bg-sem-background p-4 shadow-lg" data-ui25810-settings="">
      <div className="text-sm font-semibold">外观 · 群聊信息</div>
      <KitSegment label="群聊信息" value={v} onChange={(x) => setChatInfoLook(x as ChatInfoLook)} options={CHAT_INFO_LOOKS.map((k) => ({ value: k, label: CHAT_INFO_LOOK_TEXT[k] }))} />
      <InfoLookPreview look={v} />
    </div>
  );
}

export default function Ui25810Harness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  useEffect(() => {
    if (ready && params.get("open") === "errors") setTimeout(() => document.querySelector<HTMLButtonElement>("[data-agent-fail-pill]")?.click(), 1200);
  }, [ready]);
  return ready ? (
    <div className="h-screen w-full bg-background">
      <Shell />
      {params.has("settings") && <Settings />}
    </div>
  ) : null;
}
