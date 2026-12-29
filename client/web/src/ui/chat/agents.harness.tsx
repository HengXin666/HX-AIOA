import { AGENT_KINDS, type AgentKind, CTX_BRIDGE_TIMEOUT_MS, CTX_WORK_SHOW_MS, bridgeFailReason, PATH_AVATAR, PATH_CHATS, type PresenceEntry, PATH_CLOUD_AGENT_GATEWAYS, PATH_CLOUD_AGENT_REGISTRY, PATH_CLOUD_AGENT_QUOTA, PATH_CLOUD_AGENT_WORKSPACE, PATH_CTX_GRANT, PATH_CTX_GRANTS, PATH_CTX_GRANT_REPLACE, REPLACE_GRACE_MS, type CtxReplace, PATH_FAVORITES, PATH_SETTINGS, type ChatMeta, type CtxChatBot, type RoomMember } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { chats } from "../../core/chats";
import { link } from "../../core/link";
import { presence } from "../../core/presence";
import { PATH_PROJECTS } from "../../core/projects-const";
import { projects } from "../../core/projects";
import { MOCK_CHATS, MOCK_NOW, MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { Conversation } from "../Conversation";
import { InspectorPane } from "../Inspector";
import InfoPage from "./info/InfoPage";
import { BotManage } from "./info/BotManage";
import { AgentReplace } from "./AgentReplace";
import { AgentPage } from "./AgentPage";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { AGENT_CHAT_SESSION, agentChatMock } from "./agent-chat-mock";
import { avatarMock, avatarMockMode, MOCK_HARK_GRANT } from "../../core/avatar-state-mock";
import TURN_FX from "../../../../../protocol/fixtures/msg-card/turns.json";
import RAW_FX from "../../../../../protocol/fixtures/feed/raw-off.json";

// ?mock=agents (#586 #590 #641 验收截图): 群里两个 Hark (恒心的 Hark, 小红的 Hark 2), 小明的本地 Agent 与没单独展示的小雨的 Gemini; 消息身份标按消息上盖的种类, 令牌已结束又没盖种类的旧消息写 Agent; 头像按在读列表里的产品画品牌; 恒心的 Hark 接了网关账号 (行下次行带 网关 / Agent 名, 管理弹层有 接的账号 与 回复归档到群)
// many=60 再接 60 个 Agent (右栏段内虚拟滚动与分页); open=info 右边换成群信息页, open=agents 换成 群里的 Agent (#591, 定时巡群与外接令牌合成一段), open=settings 换成群管理 (外接读取开关); as=member 以成员小红看 (拿不到定时巡群资料, 按服务端给的只读名单列, #601); idle 定时巡群不在听; manage 自动打开恒心的 Hark 的管理弹层
const q = new URLSearchParams(location.search);
const CH = "1101";
const OPEN = q.get("open");
const MEMBER = q.get("as") === "member";
const IDLE = q.has("idle");
// work=working|failed|timeout (#681): 恒心的 Hark (桥接) 的工作状态, 同时小明的 Claude Code (读写模式) 在处理
const WORK = q.get("work");
// feed=off (#710): 恒心的 Hark 关了 "回复按信息流展示"; poll=settings 打开定时巡群 Codex 早报的设置页, pollfeed=off 时它关了同一个开关
const FEED_OFF = q.get("feed") === "off";
const POLL_SETTINGS = q.get("poll") === "settings";
const POLL_FEED_OFF = q.get("pollfeed") === "off";
// face (#711): 恒心的 Hark 由接入人设了头像, 消息, @ 候选, 右栏, 群资料都画这张; at: 打开后在输入框敲一个 @ 弹出候选
const FACE_ID = q.has("face") ? "av_agent_hark" : undefined;
const AT = q.has("at");
// turn (#711): 恒心的 Hark 回一张回合卡 (已完成), 卡头头像与别处同一张
const TURN = q.has("turn");
// rawfeed=1 (#710): 两个 Agent 都关了 "回复按信息流展示" 之后的新回复: 恒心的 Hark 的回合卡里留着代码块原文, Codex 早报那条正文是推送的原文 (protocol/fixtures/feed/raw-off.json, 安卓截图同一份)
const RAW = q.get("rawfeed") === "1";
// noface (#757): 群里的人都没设头像, 截图对照真人画人形, 没头像的 Agent 画内置二次元头像
const NOFACE = q.has("noface");
const USER_FACE = "av_u";
// chat=busy: 恒心的 Hark 的网关账号在干活, 点右栏它那一行看临时对话里输入框上方的工作状态行 (agent-chat-mock.ts)
const CHAT_BUSY = q.get("chat") === "busy";
// #2153: turn 的回合卡卡尾有 打开对话 (接入人能点, as=member 置灰); menu 打开恒心的 Hark 那一行的菜单 (替换为…); replace[=progress|grace] 直接打开替换弹窗 (选账号 / 第 4 步等报到 / 宽限可撤回)
const MENU = q.has("menu");
const REPLACE = q.get("replace");
const OWNER = MOCK_USERS[0]!;
const ME = MOCK_USERS[MEMBER ? 2 : 0]!;
const MIN = 60_000;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const CHAT_SEG = "/chats/";
const ctxSrc = (id: string, name: string, kind?: string) => ({ type: "ctx", id, name, ...(kind ? { kind } : {}) });

const BOTS: CtxChatBot[] = [
  { id: "ctx:ctx_hk1", name: "恒心的 Hark", label: "Hark", kind: "cloud-user", face: { ...(FACE_ID ? { avatar: FACE_ID } : {}), product: "hark" }, product: "hark", issuer: { id: OWNER.id, name: "恒心" }, canMention: true, joined: true, target: { gateway: "gw_hark", agentId: "agent_hark", accountId: "acc_hark", ...(CHAT_BUSY ? { projectId: AGENT_CHAT_SESSION } : {}) }, archive: true, ...(FEED_OFF ? { feed: false } : {}), mode: "bridge", ...(MEMBER ? {} : { canEdit: true }) },
  { id: "ctx:ctx_hk2", name: "小红的 Hark 2", label: "Hark 2", kind: "cloud-user", face: { product: "hark" }, product: "hark", issuer: { id: "u_xh", name: "小红" }, canMention: true, joined: true },
  { id: "ctx:ctx_xm01", name: "小明的 Claude Code", label: "Claude Code", kind: "local", face: { product: "claude" }, product: "claude", issuer: { id: "u_xm", name: "小明" }, canMention: true, joined: true },
  { id: "ctx:ctx_xy01", name: "小雨的 Gemini", label: "Gemini", kind: "local", face: {}, product: "gemini", issuer: { id: "u_xy", name: "小雨" }, canMention: false, joined: true },
];
// migrate=before|after (#2123 迁移前后对照): 恒心的 Hark 是 Hark 主号 (接网关账号 hark-01) 的接入 Agent, 在读 face 带接入时生成的种子;
// before 不带 shown (按种子画二次元, 老逻辑), after 带服务端迁移后算好的 shown (种子提到网关账号上, 同一张); 头像 state 走假服务端 core/avatar-state-mock.ts
const MIGRATE = avatarMockMode(q);
const AVATARS = MIGRATE ? avatarMock(MIGRATE) : null;
if (AVATARS) BOTS[0] = { ...BOTS[0]!, face: AVATARS.botFace(MOCK_HARK_GRANT, "hark") };
// group=1 (#877): 自助接入的分组, 两个 Hark 一组, Claude Code 一组, Gemini 没分组排在后面; 组头点一下折叠
if (q.get("group") === "1") {
  const g = { "ctx:ctx_hk1": { project: "HX-AIOA", purpose: "写代码", account: "主账号" }, "ctx:ctx_hk2": { project: "HX-AIOA", purpose: "写代码", account: "主账号" }, "ctx:ctx_xm01": { project: "HX-OA", purpose: "评审", account: "未注明" } } as const;
  BOTS.forEach((b, i) => {
    const x = g[b.id as keyof typeof g];
    if (x) BOTS[i] = { ...b, group: { ...x } };
  });
}
// many=60: 群里接了很多 Agent, 看右栏 Agent 段的段内虚拟滚动与按页展开 (每页 AGENT_PAGE 个, 滚到底展开下一页, 到底写总数)
const MANY = Number(q.get("many") ?? 0);
const MANY_PRODUCTS = ["claude", "codex", "gemini", "hark"] as const;
const MANY_PEOPLE = [{ id: "u_xm", name: "小明" }, { id: "u_xh", name: "小红" }, { id: "u_xy", name: "小雨" }, { id: OWNER.id, name: "恒心" }];
for (let i = 1; i <= MANY; i++) {
  const product = MANY_PRODUCTS[i % MANY_PRODUCTS.length]!;
  const who = MANY_PEOPLE[i % MANY_PEOPLE.length]!;
  BOTS.push({ id: `ctx:ctx_many${i}`, name: `${who.name}的 Agent ${i}`, label: `Agent ${i}`, kind: i % 3 ? "local" : "cloud-user", face: { product }, product, issuer: who, canMention: i % 5 !== 0, joined: i % 7 !== 0 });
}
// 网关与工作区 (#641): 管理弹层按 target.gateway / agentId 解析 "接的账号"; 改归档开关时回 grant
const GATEWAYS = [{ id: "gw_hark", name: "家里", base: "https://hark.example", at: MOCK_NOW }];
const WORKSPACE = { groups: [], agents: [{ id: "agent_hark", name: "Hark", groupId: "g_hark", accountId: "acc_hark", status: "working" }, ...(REPLACE !== null ? [{ id: "agent_spare", name: "备用号", groupId: "g_hark", accountId: "acc_spare", status: "idle" }, { id: "agent_lab", name: "实验号", groupId: "g_hark", accountId: "acc_lab", status: "working" }] : [])], accounts: [] };
const REPLACE_AT = MOCK_NOW - 2 * MIN;
const REPLACE_SIDE = { from: { target: { gateway: "gw_hark", agentId: "agent_hark", accountId: "acc_hark" }, product: "hark" as const }, to: { target: { gateway: "gw_hark", agentId: "agent_spare", accountId: "acc_spare" }, product: "hark" as const } };
const REPLACE_ST: Record<string, CtxReplace> = {
  progress: { phase: "joining", step: 4, at: REPLACE_AT, deadline: REPLACE_AT + 3 * MIN, shadow: "ctx_shadow", wait: "turn", ...REPLACE_SIDE },
  grace: { phase: "grace", step: 6, at: REPLACE_AT, deadline: Date.now() + REPLACE_GRACE_MS - MIN, shadow: "ctx_shadow", wait: "turn", switched: Date.now() - MIN, ...REPLACE_SIDE },
};
const GRANT = {
  id: BOTS[0]!.id.slice("ctx:".length),
  name: BOTS[0]!.label,
  uid: OWNER.id,
  kind: BOTS[0]!.kind,
  product: BOTS[0]!.product,
  scope: { kind: "room", channel: CH },
  perms: ["read", "listen", "send"],
  triggers: ["mention"],
  prefix: "",
  created: MOCK_NOW,
  expires: MOCK_NOW + 90 * 86_400_000,
  target: BOTS[0]!.target,
  archive: BOTS[0]!.archive,
  // 权限变更记录 (#882): 一条颁发人改的, 一条认不出的人
  permsLog: [
    { by: OWNER.id, at: MOCK_NOW - 3 * 86_400_000, from: ["read", "listen", "send", "dispatch"], to: ["read", "listen", "send"] },
    { by: "u_gone", at: MOCK_NOW - 20 * 60_000, from: ["read", "send"], to: ["read", "listen", "send"] },
  ],
};
// perms=fail: 保存权限时服务端拒收, 看错误原样提示
const PERMS_FAIL = q.get("perms") === "fail";
// 定时巡群的云 Agent (群密钥) 一个, 群资料里与外接令牌的合在一段 (#591)
const POLL = { keyId: "k_codex", sourceId: "agent:k_codex", name: "Codex 早报", reads: [CH], created: MOCK_NOW - 3 * 86_400_000, joined: MOCK_NOW - 3 * 86_400_000, active: MOCK_NOW - 5 * MIN, ...(POLL_FEED_OFF ? { feed: false } : {}) };
const CHATS: ChatMeta[] = MOCK_CHATS.map((c) => (c.channel !== CH ? c : MEMBER ? { ...c, role: "member" } : { ...c, role: "owner", agents: [POLL] }));
const MEMBERS: RoomMember[] = MOCK_USERS.slice(0, 6).map((u, i) => ({ id: u.id, name: u.name, display: u.display, role: i === 0 ? "owner" : "member", joined: MOCK_NOW, avatar: u.avatar }));
let seq = 200;
const ev = (source: { type: string; id: string; name: string; kind?: string }, title: string, at: number) => ({ id: `e${++seq}`, seq, ts: MOCK_NOW - at * MIN, kind: "event", channel: CH, priority: "happening", source, ...(source.type === "user" ? { by: source.id.slice(5) } : {}), data: { title, severity: "info" } });
const MESSAGES = [
  ev({ type: "user", id: "user:u_xh", name: "小红" }, "@恒心的 Hark 帮我把周报整理一下", 30),
  ev(ctxSrc("ctx:ctx_hk1", "恒心的 Hark", "cloud-user"), "周报草稿放群文件了, 改动按模块分了三段", 28),
  ev(ctxSrc("ctx:ctx_hk2", "小红的 Hark 2", "cloud-user"), "我补了数据部分的图表", 20),
  ev(ctxSrc("ctx:ctx_xm01", "小明的 Claude Code", "local"), "#230 的缓存键已改成按 lockfile 算", 12),
  ev(ctxSrc("ctx:ctx_xy01", "小雨的 Gemini", "local"), "测试用例跑完了, 两条按时钟的跳过", 10),
  ev(ctxSrc("ctx:ctx_old", "老周的助手"), "上周的构建日志我归档了 (这把令牌已结束)", 8),
];
if (TURN) {
  const x = (TURN_FX as { name: string; quote: string; card: { face: { title: string } } }[]).find((t) => t.name !== "going") ?? (TURN_FX as { card: { face: { title: string } } }[])[0]!;
  const e = ev(ctxSrc("ctx:ctx_hk1", "恒心的 Hark", "cloud-user"), x.card.face.title, 2);
  MESSAGES.push({ ...e, data: { ...e.data, card: x.card } } as typeof e);
}

// thread=multi (#867 评审 r3): 我一条 @ 了恒心的 Hark 与小明的 Claude Code, 各回一串挂在根下, 两串之间留一道空, 竖线断开
if (q.get("thread") === "multi") {
  const me = { type: "user", id: `user:${OWNER.id}`, name: OWNER.display ?? OWNER.name };
  const root = { ...ev(me, "@恒心的 Hark @小明的 Claude Code 帮看下 #661 的截图哪里不对", 4), mentions: ["ctx:ctx_hk1", "ctx:ctx_xm01"] };
  const ref = { seq: root.seq, id: root.id, src: me.id, text: root.data.title };
  MESSAGES.push(root as (typeof MESSAGES)[number]);
  for (const [id, name, kind, text, at] of [["ctx:ctx_hk1", "恒心的 Hark", "cloud-user", "配色对比度不够, 次要文字看不清。", 3], ["ctx:ctx_xm01", "小明的 Claude Code", "local", "输入栏底色发灰, 占位字也淡。", 2], ["ctx:ctx_hk1", "恒心的 Hark", "cloud-user", "我出一版对比度调高的。", 1]] as const) {
    MESSAGES.push({ ...ev(ctxSrc(id, name, kind), text, at), reply: ref } as (typeof MESSAGES)[number]);
  }
}
// order=1 (#904): 主流严格按时间; 我 @ 桥接 Hark, 小红插话, Hark 回 3 条 (框在首条回复处, 根下 "已回复 3 条"); 非桥接 Claude Code 原地连发 3 条各在原位, 不进框 (#1059)
if (q.get("order") === "1") {
  const me = { type: "user", id: `user:${OWNER.id}`, name: OWNER.display ?? OWNER.name };
  const hk = ctxSrc("ctx:ctx_hk1", "恒心的 Hark", "cloud-user");
  const cc = ctxSrc("ctx:ctx_xm01", "小明的 Claude Code", "local");
  const root = { ...ev(me, "@恒心的 Hark 帮我把 #904 的验收清单列一下", 9), mentions: ["ctx:ctx_hk1"] };
  MESSAGES.push(root as (typeof MESSAGES)[number]);
  MESSAGES.push(ev({ type: "user", id: "user:u_xh", name: "小红" }, "我先去开会, 回来看", 8.5));
  const ref = { seq: root.seq, id: root.id, src: me.id, text: root.data.title };
  MESSAGES.push({ ...ev(hk, "第一条: 非桥接回复在自己的位置", 8), reply: ref } as (typeof MESSAGES)[number]);
  MESSAGES.push(ev(cc, "#904 的分支我拉好了", 7.5));
  MESSAGES.push(ev(cc, "协议样例在 order.json", 7.4));
  MESSAGES.push(ev(cc, "单测 33 项过了", 7.3));
  MESSAGES.push(ev(hk, "第二条: 非桥接连发合成原地框", 7));
  MESSAGES.push(ev({ type: "user", id: "user:u_xh", name: "小红" }, "开完了", 6.5));
  MESSAGES.push(ev(hk, "第三条: 桥接框锚在首条回复", 6));
}
if (RAW) {
  const done = (TURN_FX as { name: string; card: { face: Record<string, unknown> } }[]).find((t) => t.name === "done")!;
  MESSAGES.push(ev({ type: "user", id: `user:${OWNER.id}`, name: OWNER.display ?? OWNER.name }, RAW_FX.ask, 6));
  const t = ev(ctxSrc("ctx:ctx_hk1", "恒心的 Hark", "cloud-user"), RAW_FX.ask, 5);
  const at = MOCK_NOW - 5 * MIN;
  const card = { state: "done", parts: [{ type: "markdown", text: RAW_FX.reply, at }], face: { ...done.card.face, title: RAW_FX.ask.replace(`@${BOTS[0]!.name} `, ""), at, end: at + MIN, upd: at + MIN, facts: [{ label: "文字", value: "1 段" }, { label: "用时", value: "1 分" }] } };
  MESSAGES.push({ ...t, data: { ...t.data, card } } as typeof t);
  const p = ev({ type: "agent", id: POLL.sourceId, name: POLL.name }, RAW_FX.pollTitle, 2);
  MESSAGES.push({ ...p, data: { ...p.data, summary: RAW_FX.poll } } as typeof p);
}

mockApi(ME, (path, init, url) => {
  const av = AVATARS?.route(path, init);
  if (av !== undefined) return av;
  if (path === PATH_CHATS) return { chats: CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path === PATH_FAVORITES) return { favorites: [] };
  if (path === PATH_CLOUD_AGENT_GATEWAYS) return { gateways: GATEWAYS };
  if (path === PATH_CLOUD_AGENT_REGISTRY) return { rev: "r1", ttl: 86_400, gateways: GATEWAYS.map((g) => ({ ...g, role: "owner" })) };
  const busy = CHAT_BUSY ? agentChatMock(path) : undefined;
  if (busy) return busy;
  if (path === PATH_CLOUD_AGENT_WORKSPACE.replace("{id}", "gw_hark")) return WORKSPACE;
  if (path === PATH_CLOUD_AGENT_QUOTA.replace("{id}", "gw_hark")) return { accounts: [{ accountId: "acc_hark", meters: [{ id: "daily", label: "今日额度", used: 20, limit: 100, unit: "token", percent: 20 }] }], totals: [] };
  // 右栏行菜单 移出群 (#773): 吊销令牌
  if (path.startsWith(PATH_CTX_GRANT.replace("{id}", "")) && init?.method === "DELETE") return {};
  // 桥接 Agent 重置 (#811): 等一会儿再回, 看得到确认键转圈
  if (path === `${PATH_CTX_GRANT.replace("{id}", GRANT.id)}/reset` && init?.method === "POST") return new Promise((r) => setTimeout(() => r({ grant: { ...GRANT, target: { ...GRANT.target, projectId: "p_new" } } }), 1500));
  // 替换弹窗的候选 (#2153) 行上的额度 (批量读, 同接入面板)
  const quotaOf = (accountId: string) => ({ accountId, meters: [{ id: "daily", label: "今日额度", used: accountId === "acc_lab" ? 85 : 30, limit: 100, unit: "token", percent: accountId === "acc_lab" ? 85 : 30 }] });
  if (path.endsWith("/account-quotas")) return { quotas: (url.searchParams.get("ids") ?? "").split(",").map(quotaOf) };
  const acct = /\/gw_hark\/accounts\/(acc_\w+)\/quota$/.exec(path)?.[1];
  if (acct) return quotaOf(acct);
  if (path === PATH_CTX_GRANTS) return { grants: [GRANT] };
  if (path === PATH_CTX_GRANT_REPLACE.replace("{id}", GRANT.id)) return { replace: REPLACE_ST[REPLACE ?? ""] ?? null };
  if (path === PATH_CTX_GRANT.replace("{id}", GRANT.id) && init?.method === "PATCH") {
    const p = JSON.parse(String(init.body ?? "{}")) as { archive?: boolean; perms?: string[]; root?: boolean };
    // root (#1488): 全给按种类允许集现算; 关掉保留当前权限
    if (p.root) Object.assign(p, { perms: [...AGENT_KINDS[GRANT.kind as AgentKind].perms] });
    if (p.root === false) delete (GRANT as { root?: boolean }).root;
    if (p.perms && PERMS_FAIL) return Response.json({ error: "权限被收窄: 这个产品只能给读消息", code: "BAD_REQUEST" }, { status: 400 });
    if (p.perms) GRANT.permsLog = [...GRANT.permsLog, { by: OWNER.id, at: Date.now(), from: GRANT.perms, to: p.perms }];
    Object.assign(GRANT, p);
    return { grant: { ...GRANT } };
  }
  if (path.startsWith(AVATAR_BASE)) {
    const id = decodeURIComponent(path.slice(AVATAR_BASE.length));
    return NOFACE && id.startsWith(USER_FACE) ? undefined : mockAvatar(id);
  }
  const at = path.indexOf(CHAT_SEG);
  if (at < 0) return undefined;
  const tail = path.slice(at + CHAT_SEG.length).split("/").slice(1).join("/");
  if (tail === "members") return { members: MEMBERS };
  if (tail === `agents/${POLL.keyId}` && init?.method === "PATCH") return { agent: { ...POLL, ...(JSON.parse(String(init.body ?? "{}")) as object) } };
  if (tail === "presence") return { online: [MOCK_USERS[1]!.id], seen: {} };
  if (tail === "ctx") return { bots: BOTS, polls: [{ name: POLL.name, sourceId: POLL.sourceId }] };
  if (tail === "messages") return { messages: MESSAGES, head: seq };
  if (/^turns\/\d+\/record$/.test(tail)) return { agent: BOTS[0]!.name, owner: "恒心", items: [] };
  return undefined;
});

function Page() {
  const page = OPEN === "agents" || OPEN === "settings" ? OPEN : null;
  const info = page || OPEN === "info";
  const [manage, setManage] = useState(q.has("manage"));
  return (
    <div className="flex h-screen">
      <div className="min-w-0 flex-1">
        <Conversation channel={CH} narrow={false} pane onPane={() => undefined} />
      </div>
      {info ? (
        <div className="w-[420px] overflow-auto border-l">
          <InfoPage channel={CH} page={page} />
        </div>
      ) : (
        <InspectorPane channel={CH} onClose={() => undefined} />
      )}
      {page === "agents" && manage && <BotManage channel={CH} bot={BOTS[0]!} onClose={() => setManage(false)} />}
      {REPLACE !== null && <AgentReplace channel={CH} bot={BOTS[0]!} onClose={() => undefined} />}
      {POLL_SETTINGS && <AgentPage channel={CH} sourceId={POLL.sourceId} tab="settings" onClose={() => undefined} />}
    </div>
  );
}

function workTyping(): PresenceEntry[] {
  if (!WORK) return [];
  const now = Date.now();
  const hark = { id: BOTS[0]!.id, name: BOTS[0]!.name };
  const local = { id: BOTS[2]!.id, name: BOTS[2]!.name, until: now + 2 * MIN };
  if (WORK === "failed") return [{ ...hark, until: now + CTX_WORK_SHOW_MS, work: { state: "failed", reason: bridgeFailReason("replyFail", "超过 30 分钟仍未回完") } }];
  // 超时: 截止已过, 客户端按 due 自己翻
  const due = WORK === "timeout" ? now - MIN : now + CTX_BRIDGE_TIMEOUT_MS;
  return [{ ...hark, until: due + CTX_WORK_SHOW_MS, work: { state: "working", due, live: "正在执行 读取群文件" } }, ...(WORK === "working" ? [local] : [])];
}

function typeAt(): void {
  const box = document.querySelector("textarea");
  if (!box) return;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "@");
  box.setSelectionRange(1, 1);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.focus();
}

export default function AgentsHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void mockSignIn().then(async () => {
      chats.attach();
      projects.attach();
      presence.attach();
      await chats.loadChats();
      if (!IDLE) link.frames.emit({ t: "presence", channel: CH, listening: [{ id: POLL.keyId, name: POLL.name }], typing: workTyping() });
      setReady(true);
      if (AT) setTimeout(typeAt, 1200);
      if (MENU) setTimeout(() => document.querySelector<HTMLElement>('[data-rail-agent="bridge"] [data-rail-agent-more]')?.click(), 1200);
    });
  }, []);
  return <div className="h-screen w-full bg-background">{ready && <Page />}</div>;
}
