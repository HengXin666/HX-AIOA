import { BRIDGE_REASON, CTX_BRIDGE_TIMEOUT_MS, MENTION_REASON, PATH_AVATAR, PATH_CHATS, PATH_CTX_GRANTS, PATH_SETTINGS, type ChatMeta, type CtxGrant, type Envelope, type ProjectsView, type TaskSnapshot } from "@hx-aioa/protocol";
import { link } from "../../core/link";
import { feed } from "../../core/feed";
import { MOCK_ITEMS, MOCK_WAITING } from "../../core/bell-mock";
import { presence } from "../../core/presence";
import { useEffect, useState } from "react";
import { setPane } from "../../app/hooks";
import { chats } from "../../core/chats";
import { projects } from "../../core/projects";
import { MOCK_ME, MOCK_NOW, MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { adminRoute } from "../project/admin-mock";
import { Shell } from "../Shell";

// ?mock=chatshell: 整个外壳打开一个群 (#417 看列表与消息区的比例); &pane=1 打开右栏群资料; &work=1 本群两个与别的群一个 Agent 在工作 (#773 输入框左上角胶囊与侧栏左下角全局进度)
// &unread=<n> (#527 角标单一来源): 不开群停在消息列表, 竞品分析来 n 条别人发的, 视觉稿 3 条其中一条 @我, 产品周会设成免打扰来 6 条 (灰色不计总数) 且有草稿; 列表, 侧栏最近与项目树的数字应一致
// &board=25885: 线上 2026-12-26 19:50 UTC 那 5 个 "异常" (@ 后 5 分钟没开工, 网关其实在忙前一件); &board=25885fix: 同一幕修后, 截止核对网关忙闲, 5 个是工作中写排在后面
// &board=busy: 侧栏 Agent 状态 (#1490) 有桥接工作中 (在议题里), 读写 Agent 自报处理中, 出错, 超时, 在线待命与空闲; &board=idle: 没人在跑, 只有空闲与一个出错; 加 &hash=%23/overview/bots 看 Agent 看板整页; 两种都给各群在读里我接入的那几个, 行右键 / ⋯ 菜单 (#1507) 是全的
const params = new URLSearchParams(location.search);
const CH = "1001";
const MIN = 60_000;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const who = (id: string) => MOCK_USERS.find((u) => u.id === id)!;
let seq = 200;
const ev = (uid: string, title: string, at: number, extra: Record<string, unknown> = {}) => ({
  id: `e${++seq}`,
  seq,
  ts: MOCK_NOW - at * MIN,
  kind: "event",
  channel: CH,
  priority: "happening",
  source: { id: `user:${uid}`, name: who(uid).display },
  by: uid,
  data: { title, severity: "info" },
  ...extra,
});
const NO_FACE = "u_xy";
const MEMBERS = MOCK_USERS.filter((u) => [MOCK_ME, "u_xm", "u_xh", NO_FACE, "u_lw"].includes(u.id));
const MESSAGES = [
  ev("u_lw", "下周评审的需求清单我放到群公告了, 大家先过一遍", 42),
  ev("u_xm", "收到, 我把登录改版那条拆成两期", 38),
  ev("u_xm", "第一期只做扫码登录, 第二期再接企业微信", 37),
  ev(MOCK_ME, "可以, 两期都写上验收标准, 评审时逐条过", 30),
  ev("u_xh", "交互稿今晚更新, 列表页的比例按电脑宽度重新排了", 12, { reply: { seq: 202, id: "e202", src: "小明", text: "收到, 我把登录改版那条拆成两期" } }),
  ev(NO_FACE, "我还没设头像", 8),
  ev(MOCK_ME, "好, 截图发群里看看", 6),
];

// &read=<n> (#530 上屏即读): 本群在已读位置之后又来 n 条别人发的; 打开停在 "以下为新消息", 列表与侧栏的未读数只随露出来的消息往下走, 滚到底才清零
const READ_N = Number(params.get("read")) || 0;
const READ_AT = seq;
for (let i = 0; i < READ_N; i++) MESSAGES.push(ev(i % 2 ? "u_xh" : "u_xm", `竞品跟进第 ${i + 1} 条: ${["定价页改了", "截图在群文件", "我晚点整理成表"][i % 3]}`, 5 - i * 0.05));

// &flow=1: 工作流 "需求到 PR" 停在等我确认, 群里一张待点的卡与一张早先已继续的卡 (#819)
const FLOW_SRC = { id: "workflow:fl_demo", name: "工作流 需求到 PR", type: "workflow" };
const confirmMsg = (state: string, text: string, at: number, by?: string) =>
  ev(MOCK_ME, `等 恒心 确认: ${text}`, at, { source: FLOW_SRC, data: { title: text, severity: "info", flow: { run: `fr_${at}`, node: "c", confirm: { state, owner: MOCK_ME, ownerName: "恒心", text, ...(by ? { by, byName: who(by).display } : {}) } } } });
if (params.has("flow")) MESSAGES.push(confirmMsg("continued", "登录页文案的调研看一眼", 5, MOCK_ME), ev(MOCK_ME, "@恒心的 Hark 调研这个需求, 列出要改的地方:\n列表页加暗色主题", 4, { source: FLOW_SRC }), confirmMsg("waiting", "调研结果: 要改三处 (列表底色, 卡片边框, 分割线), 没问题再开发", 1));

// &repo=hxoa: 群与所在项目继承映射的 hxoa 工作区仓库; &repo=own: 群主另填了仓库 (#845)
const REPO = params.get("repo");
const INHERIT = { url: "https://github.com/HengXin666/HX-AIOA", from: "hxoa", ws: "HX-AIOA", level: "project" } as const;
function withRepos(path: string, r: unknown): unknown {
  if (!REPO || !r) return r;
  if (path === PATH_CHATS) return { chats: (r as { chats: ChatMeta[] }).chats.map((c) => (c.channel === CH ? { ...c, repoInherit: INHERIT, ...(REPO === "own" ? { repo: "https://github.com/lolioa/HX-UI" } : {}) } : c)) };
  const v = r as ProjectsView;
  return Array.isArray(v.projects) ? { ...v, projects: v.projects.map((p) => (p.id === "j:product" ? { ...p, repoInherit: INHERIT } : p)) } : r;
}

const BOARD = params.get("board");
const grantOf = (id: string, name: string, channel: string, used: number): CtxGrant => ({ id, name, uid: MOCK_ME, kind: "cloud-user", product: "hark", scope: { kind: "room", channel }, perms: ["read"], triggers: [], prefix: "", created: MOCK_NOW - 3 * 86_400_000, expires: Date.now() + 86_400_000, joined: MOCK_NOW - 2 * 86_400_000, used }) as CtxGrant;
const GRANTS = [grantOf("ctx_h1", "前端开发-衡汐", CH, Date.now() - 3 * MIN), grantOf("ctx_d1", "调度统计-衡渚", "1002", Date.now() - 47 * MIN), grantOf("ctx_n1", "前端开发-衡宁", "1003", Date.now() - 3 * 60 * MIN), grantOf("ctx_p1", "NeKo-PM", CH, Date.now() - 20 * MIN)];

mockApi(MOCK_USERS[0]!, (path, init, url) => {
  if (BOARD && path === PATH_CTX_GRANTS) return { grants: GRANTS };
  // 行菜单 (#1507): 各群在读里有我接入的这几个, 菜单才有 和它对话 / 管理 / 移出群
  const room = BOARD ? /\/chats\/([^/]+)\/ctx$/.exec(path)?.[1] : undefined;
  if (room) return { bots: GRANTS.filter((g) => g.scope.kind === "room" && g.scope.channel === room).map((g) => ({ id: `ctx:${g.id}`, name: g.name, label: g.name, kind: "cloud-user", product: "hark", issuer: { id: MOCK_ME, name: "恒心" }, canMention: true, joined: true, mode: "bridge" })), polls: [], featured: [], templates: [] };
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path.startsWith("/api/v1/flow-runs/")) return { run: { id: path.split("/")[4], state: "running" } };
  if (path.includes(`/chats/${CH}/messages`)) return { messages: MESSAGES, head: seq };
  // 与服务端 brief 同形: 设了头像才带 avatar; 小雨没设头像 (#462 看中性人形)
  if (path.includes(`/chats/${CH}/members`)) return { members: MEMBERS.map((u) => ({ id: u.id, name: u.name, display: u.display, role: "member", joined: MOCK_NOW, ...(u.id === NO_FACE ? {} : { avatar: u.avatar }) })) };
  const r = withRepos(path, adminRoute(path, init, url));
  if (READ_N && path === PATH_CHATS) return { chats: (r as { chats: ChatMeta[] }).chats.map((c) => (c.channel === CH ? { ...c, read: READ_AT } : c)) };
  if (UNREAD && path === PATH_CHATS) return { chats: (r as { chats: ChatMeta[] }).chats.map((c) => (c.channel === "1004" ? { ...c, notify: "mute" } : c)) };
  if (r === undefined && (init?.method === "PUT" || init?.method === "PATCH")) return {};
  return r;
});

const UNREAD = Number(params.get("unread")) || 0;
const LINE = ["对标那家的定价页改了", "截图在群文件里", "我晚点整理成表"];
const inbox = (channel: string, uid: string, title: string, extra: Record<string, unknown> = {}) => link.frames.emit({ t: "ev", ev: { ...ev(uid, title, 1), channel, ...extra } });
let scened = false;
function unreadScene(): void {
  if (scened) return;
  scened = true;
  localStorage.setItem("aioa.draft.1004", "周会纪要我来写");
  for (let i = 0; i < UNREAD; i++) inbox("1002", i % 2 ? "u_xh" : "u_xm", LINE[i % LINE.length]!);
  inbox("1003", "u_xh", "稿子换了一版");
  inbox("1003", "u_lw", "@恒心 这版你看下", { mentions: [MOCK_ME] });
  inbox("1003", "u_xh", "按钮颜色再调一下");
  for (let i = 0; i < 6; i++) inbox("1004", "u_lw", `周会议程第 ${i + 1} 条`);
}

async function boot(): Promise<void> {
  setPane(params.get("pane") === "1");
  await mockSignIn();
  chats.attach();
  projects.attach();
  await projects.reload();
  projects.enter("j:product");
  await chats.loadChats().catch(() => undefined);
  if (UNREAD) unreadScene();
  location.hash = params.get("hash") ?? (UNREAD ? "#/chat" : `#/chat/${CH}`);
  if (BOARD) {
    presence.attach();
    const now = Date.now();
    if (BOARD?.startsWith("25885")) {
      const fixed = BOARD === "25885fix";
      const five: [string, string, number, number][] = [["ctx_x1", "服务端开发-小寻", 23965, 95], ["ctx_x2", "量化开发-小比", 24450, 94], ["ctx_x3", "服务端开发-小统", 24429, 94], ["ctx_x4", "服务端开发-小降", 23241, 91], ["ctx_x5", "$议题优化", 22727, 5]];
      const row = ([id, name, topic, ago]: (typeof five)[number]) =>
        fixed
          ? { id: `ctx:${id}`, name, topic, until: now + CTX_BRIDGE_TIMEOUT_MS, work: { state: "working" as const, due: now + CTX_BRIDGE_TIMEOUT_MS, live: BRIDGE_REASON.queued, at: now - ago * 1000 } }
          : { id: `ctx:${id}`, name, topic, until: now + 120_000, work: { state: "failed" as const, reason: BRIDGE_REASON.unstarted, at: now - ago * 1000 } };
      link.frames.emit({ t: "presence", channel: CH, listening: [], typing: [
        { id: "ctx:ctx_w1", name: "架构开发-小选型", topic: 24789, until: now + CTX_BRIDGE_TIMEOUT_MS, work: { state: "working", due: now + CTX_BRIDGE_TIMEOUT_MS, live: "正在调用工具: run_subagent", at: now - 20_000 } },
        { id: "ctx:ctx_w2", name: "开发-信息流UI优化", topic: 25810, until: now + CTX_BRIDGE_TIMEOUT_MS, work: { state: "working", due: now + CTX_BRIDGE_TIMEOUT_MS, live: "正在执行 pnpm run typecheck", at: now - 60_000 } },
        ...five.map(row),
      ] });
    } else if (BOARD === "busy") {
      link.frames.emit({ t: "presence", channel: CH, listening: [], typing: [
        { id: "ctx:ctx_h1", name: "前端开发-衡汐", until: now + CTX_BRIDGE_TIMEOUT_MS, topic: 20295, work: { state: "working", due: now + CTX_BRIDGE_TIMEOUT_MS, live: "正在执行 pnpm run typecheck", at: now - 40_000 } },
        { id: "ctx:ctx_p1", name: "NeKo-PM", until: now + 120_000 },
      ] });
      link.frames.emit({ t: "presence", channel: "1002", listening: [{ id: "k_patrol", name: "竞品巡群", until: now + 45_000 }], typing: [{ id: "ctx:ctx_d1", name: "调度统计-衡渚", until: now + 120_000, work: { state: "failed", reason: MENTION_REASON.sendFail, at: now - 70_000 } }] });
      link.frames.emit({ t: "presence", channel: "1003", listening: [], typing: [{ id: "ctx:ctx_x1", name: "视觉稿 Claude Code", until: now + 120_000, work: { state: "working", due: now - 1_000, at: now - CTX_BRIDGE_TIMEOUT_MS } }] });
    } else {
      link.frames.emit({ t: "presence", channel: "1002", listening: [], typing: [{ id: "ctx:ctx_d1", name: "调度统计-衡渚", until: now + 120_000, work: { state: "failed", reason: MENTION_REASON.sendFail, at: now - 70_000 } }] });
    }
  }
  // &feed: 灌一份总览快照, 侧栏 需要我 / 进行中 有数 (同 ?mock=settings&feed); &inbox: 别的群两条 @我, 侧栏收件箱 (#2549 并进需要我) 有行
  if (params.has("feed")) {
    feed.attach();
    const running = { id: "t2", title: "整理本周 issue", agent: "Claude Code", state: "running", updated: Date.now() - 60_000, progress: 0.4 } as unknown as TaskSnapshot;
    link.frames.emit({ t: "overview", overview: { generatedAt: Date.now(), layers: { need_me: MOCK_ITEMS.filter((i) => i.ev.priority === "need_me") }, tasks: [...MOCK_WAITING, running] } });
  }
  if (params.has("inbox")) {
    const at = (id: string, channel: string, by: string, title: string): Envelope => {
      const u = MOCK_USERS.find((x) => x.id === by) ?? MOCK_USERS[1]!;
      return { id, seq: 900 + Number(id.slice(2)), ts: Date.now() - 5 * MIN, kind: "event", channel, priority: "happening", by: u.id, source: { type: "user", id: `user:${u.id}`, name: u.display }, data: { title, severity: "info" }, mentions: [MOCK_ME] } as Envelope;
    };
    link.frames.emit({ t: "ev", ev: at("ib1", "1002", MOCK_USERS[1]!.id, "@恒心 竞品表我更新了, 帮忙看下第三列") } as never);
    link.frames.emit({ t: "ev", ev: at("ib2", "1004", MOCK_USERS[2]!.id, "@恒心 周会改到周五下午 3 点") } as never);
  }
  if (params.has("work")) {
    presence.attach();
    const due = Date.now() + CTX_BRIDGE_TIMEOUT_MS;
    const w = (id: string, name: string, live: string) => ({ id, name, until: due, work: { state: "working" as const, due, live } });
    link.frames.emit({ t: "presence", channel: CH, listening: [], typing: [w("ctx:h1", "恒心的 Hark", "正在执行 读取群文件"), w("ctx:c1", "小明的 Claude Code", "正在写回复")] });
    link.frames.emit({ t: "presence", channel: "1002", listening: [], typing: [w("ctx:g1", "小雨的 Gemini", "正在执行 跑测试")] });
  }
}

export default function ChatShellHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  return ready ? (
    <div className="h-screen w-full bg-background">
      <Shell />
    </div>
  ) : null;
}
