import { PATH_CLOUD_AGENT_ACCOUNT, PATH_CLOUD_AGENT_GROUPS, AGENT_NAME_TAKEN, DEFAULT_TEMPLATES, type AgentTemplate, FAMILY_PRODUCTS, FEATURED_PRODUCTS, PATH_CHAT_AGENTS, PATH_CHAT_CTX, PATH_CHAT_WORKSPACE, PATH_CLOUD_AGENT_ACCOUNTS, PATH_CLOUD_AGENT_ACCOUNT_QUOTA, PATH_CLOUD_AGENT_GATEWAYS, PATH_CLOUD_AGENT_REGISTRY, PATH_KEYS, PATH_CLOUD_AGENT_PROJECT_MESSAGES, PATH_CLOUD_AGENT_PROJECTS, PATH_CLOUD_AGENT_RUNS, PATH_CLOUD_AGENT_WORKSPACE, type CtxGrant, PATH_CTX_GRANTS, type CloudAccountQuota, type CloudMessage, type ChatWorkspace, type AgentFeatured, type CtxChatBots, agentSetupLine, agentSetupUrl, type AgentJoinedFrame, type CloudMode, type CtxGrantIssued, type OnboardResult } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { ctx } from "../../core/ctx";
import { link } from "../../core/link";
import { MOCK_PROJECTS, MOCK_USERS } from "../../core/projects-mock";
import { projects } from "../../core/projects";
import { PROJECTS_FRAME } from "../../core/projects-const";
import { AgentConnect, type ConnectStart } from "../chat/connect/AgentConnect";
import { targetShutStore } from "../chat/connect/ConnectTargets";
import { mockApi, mockSignIn } from "../dev/harness";

// ?mock=onboard: 接入 Agent 的窗口 (#534 #571 #586); &tab=push 消息推送一块 (&pushkey=1 已有一把), &menu=list 列表空白处右键 (#745); 默认 云 Agent · 用户触发; &family=local 本地 Agent, &product=<产品> 预选 (本地按 CTX_PRODUCTS, 云按 CLOUD_PRODUCTS, 群里已有一个 Hark, 默认名是 Hark 2); &mode=poll 定时巡群 (有网关账号时也能选账号直送, #693), &task=... 预填任务 (所有种类都有任务框); 都要点 生成一句话; &joined=1 复制后 1 秒假装接入; 名称填 早报 时假服务端回 AGENT_NAME_TAKEN (别人刚接的, 本地还没拉到); &featured=mine 主人改过单独展示清单, &featured=wait 在读一直没回来 (#603); &workspace=online|offline 群有工作区映射 (#612 P8, 默认没有), &wsfail=502|409 接工作区时颁发失败 (409 之后重读映射回没有, 同映射刚被删); &accounts=100 造多账号列表 (最多 300), 用来看列表内滚动; 额度按账号取 (#653): Hark 账号正常, Muse 账号低, 多出来的账号轮着 正常 / 偏低 / 出错 / 取不到, Grok 没绑账号取不到, &quota=slow 一直在读; &live=1 选了账号点 接入 后网关已送到, 进实时视图 (假对话与单账号额度), &live=1&quota=error 账号条上额度出错; 接入进度 (#653): &live=1 停在第 4 步 (已回复, 等打开链接), &stage=opened 停在第 5 步, &joined=1 (live 时 3 秒后) 全部完成; &deliverfail=1 网关没送到, 停在第 2 步给换 IP, 再加 &rotatefail=1 换 IP 也失败 (按钮留着能再试); &quota=empty 账号有额度接口但没有数据 (无额度数据); &via=copy 默认选复制提示词, &push=1 定时巡群干活方式选仅推送, &slow=1 颁发一直不回 (看颁发中); 任务模板 (#705) 用仓库自带的 agent-templates.json, &tpls=none 服务端没给模板, &tpls=wait 别的群读过, 本群在读一直不回 (产品照画, 模板区在读), &tpls=fail 模板切点第一次出错 (在读与产品照常, 重试后读到), &tpls=custom 插件按群改过的清单 (换序, 删减, 加一个群自己的); &tpl=<模板 id> 打开时选好这个模板 (配 &task= 看换回自己写的提示); 范围 (#723): 假群默认在 HX-OA 工作区 开发组 的 前端 域里, 高级设置最前是 范围 (本群 / 本域 / 本项目 / 本工作区), &place=project 群不在域里 (没有本域), &place=none 群不在任何项目 (不出范围); 账号右键 (#741): 家里网关的账号能改名, 移组, 新建分组 (改假数据, 重读看得到), &menu=<候选 id, 如 a_hark> 打开后直接弹这一行的右键菜单; 分组折叠 (#741): &shut=备用,未分组 打开前把家里网关的这几组记成收起 (选中账号所在组照样展开); 不选产品是小窗, 点产品后放大成临时编辑台
const CHANNEL = "c_demo";
const OTHER_CHANNEL = "c_other";
const REF = "ctx_demo";
const SERVER_TAKEN = "早报";
const BASE = "https://aioa.example";
const q = new URLSearchParams(location.search);
const line = (secret: string) => agentSetupLine(agentSetupUrl(BASE, secret));

const MINE: AgentFeatured = { local: ["gemini"], cloud: ["manus", "hark"] };
// 插件按群改过的清单 (切点 agent.connect.templates): 到货提醒提到最前, 只留三个, 加一个本群自己的
const byId = (id: string) => DEFAULT_TEMPLATES.find((t) => t.id === id)!;
const CUSTOM_TEMPLATES: AgentTemplate[] = [
  byId("restock"),
  { id: "oncall", name: "值班巡检", line: "看本群的告警与报错, 有要人处理的才 @ 值班的人", routes: ["cloud-poll", "cloud-user", "local"], cadence: "每 30 分钟", task: "看本群新到的告警与报错, 合并同一个根因, 有要人处理的写清影响和下一步并 @ 值班的人; 都已恢复就不出声", once: "帮我看一下本群最近的告警与报错, 合并同一个根因, 写清影响和下一步", sample: { source: "告警", items: [{ id: "tpl-oncall-1", site: "grafana.com", title: "api 5xx 比例升到 3.2%, 持续 12 分钟", kind: "news", status: "go", summary: "同一个根因: 数据库连接池打满; 已影响下单接口。", url: "https://example.com/oncall/5xx", verdict: { text: "要处理", tone: "danger", note: "超过 1% 的告警线" } }] } },
  byId("deals"),
];
const BOTS: CtxChatBots = { bots: [{ id: "ctx:ctx_hk", name: "恒心的Hark", label: "Hark", kind: "cloud-user", face: { product: "hark" }, product: "hark", issuer: { id: "u1", name: "恒心" }, canMention: true, joined: true }], polls: [], featured: q.get("featured") === "mine" ? MINE : FEATURED_PRODUCTS, templates: q.get("tpls") === "none" ? [] : q.get("tpls") === "custom" ? CUSTOM_TEMPLATES : [...DEFAULT_TEMPLATES] };
const WS = q.get("workspace");
const WS_FAIL = Number(q.get("wsfail") ?? 0);
const NO_GW = q.get("nogw") === "1";
const GATEWAYS = NO_GW ? [] : [{ id: "gw_home", name: "家里", base: "https://hark.example", at: 0 }, { id: "gw_office", name: "公司", base: "https://office.example", at: 0 }];
const MANY = Math.max(0, Math.min(300, Number(q.get("accounts") ?? 0)));
const LIVE = q.get("live") === "1";
const QUOTA = q.get("quota");
const T0 = Date.now();
const STAGE = q.get("stage");
// Agent 打开了接入链接 (stage=opened 或已接入)
const OPENED = STAGE === "opened" || q.has("joined");
const meter = (used: number, resetAt?: number) => ({ id: "daily", label: "今日额度", used, limit: 100, unit: "token" as const, percent: used, ...(resetAt ? { resetAt } : {}) });
// 每个账号的额度: 正常 / 偏低 / 出错 / 取不到 (接口 500) 四种
const quotaOf = (id: string): CloudAccountQuota | Response => {
  if (QUOTA === "error") return { accountId: id, meters: [], error: "上游拒绝了额度查询 (403)" };
  if (QUOTA === "empty") return { accountId: id, meters: [] };
  if (id === "acc_hark") return { accountId: id, meters: [meter(28, Date.now() + 5 * 3_600_000), { id: "pool", label: "周期额度", used: 41, limit: 100, unit: "token", percent: 41 }] };
  if (id === "acc_muse") return { accountId: id, meters: [meter(92)] };
  const n = Number(id.replace("acc_", "")) % 4;
  if (n === 0) return { accountId: id, meters: [meter(35)] };
  if (n === 1) return { accountId: id, meters: [meter(78)] };
  if (n === 2) return { accountId: id, meters: [], error: "Hark 拒绝了请求 (403)" };
  return Response.json({ error: "额度接口超时" }, { status: 500 });
};
// 时间与授权对齐: 颁发 T0-45 秒, 送达 (第一条) T0-40 秒, 回复 T0-30 秒, 打开链接 T0-20 秒之后才说已打开
const LIVE_MSGS: CloudMessage[] = [
  { id: "m1", role: "user", text: "请按下面的说明接入群聊 (接入说明已由网关送达)。", blocks: [], createdAt: T0 - 40_000 },
  { id: "m2", role: "assistant", text: "收到, 正在读取接入说明并登录群聊…", blocks: [], createdAt: T0 - 30_000 },
  ...(OPENED ? [{ id: "m3", role: "assistant" as const, text: "已打开接入链接, 正在用令牌登录。", blocks: [], createdAt: T0 - 15_000 }] : []),
];
const extraAccounts = Array.from({ length: MANY }, (_, i) => ({ id: `acc_${i}`, name: `账号 ${i + 1}`, handle: `user${i + 1}@example.com`, status: i % 3 === 0 ? "working" : "idle" }));
const ACCOUNT_LIST = { groups: [{ id: "g_work", name: "工作" }, { id: "g_spare", name: "备用" }], accounts: [{ id: "acc_hark", name: "Hark 账号", email: "hark@example.com", status: "working", groupId: "g_work" }, ...extraAccounts.map((a, i) => ({ id: a.id, name: a.name, email: a.handle, status: a.status, groupId: i % 2 ? "g_spare" : "g_work" }))] };
// 范围 (#723): 把假群放进开发组, 默认在前端域里
const PLACE = q.get("place");
const PLACED = PLACE === "none" ? MOCK_PROJECTS : { ...MOCK_PROJECTS, projects: MOCK_PROJECTS.projects.map((p) => (p.id === "j:dev" ? { ...p, chats: [...p.chats, { channel: CHANNEL, ord: p.chats.length, ...(PLACE === "project" ? {} : { domain: "d_fe" }) }] } : p)) };
let issued: CtxGrant | null = null;
const WORKSPACE = { groups: [], accounts: [
  { id: "acc_hark", name: "Hark 账号", handle: "hark@example.com", status: "working" },
  ...extraAccounts,
], agents: [
  { id: "a_hark", name: "Hark", accountId: "acc_hark", status: "working" },
  { id: "a_grok", name: "Grok", status: "unread" },
  ...extraAccounts.map((a, i) => ({ id: `a_${i}`, name: a.name, accountId: a.id, status: a.status })),
] };
const WORKSPACE_OFFICE = { groups: [], accounts: [
  { id: "acc_muse", name: "Muse 账号", handle: "muse@example.com", status: "idle" },
], agents: [{ id: "a_muse", name: "Muse", accountId: "acc_muse" }] };
// 账号右键改名 / 移组 / 新建分组 (#741): 改假数据, 重读时看得到
const ACCOUNT_PRE = PATH_CLOUD_AGENT_ACCOUNT.replace("{id}", "gw_home").replace("{accountId}", "");
function editAccount(path: string, init?: RequestInit): unknown {
  const body = () => JSON.parse(String(init?.body ?? "{}")) as { name?: string; groupId?: string };
  if (init?.method === "PATCH" && path.startsWith(ACCOUNT_PRE)) {
    const id = path.slice(ACCOUNT_PRE.length);
    const a = ACCOUNT_LIST.accounts.find((x) => x.id === id);
    if (!a) return Response.json({ error: "账号不存在" }, { status: 404 });
    const p = body();
    if (p.name) {
      a.name = p.name;
      for (const x of WORKSPACE.agents) if (x.accountId === id) x.name = p.name;
    }
    if (p.groupId) a.groupId = p.groupId;
    return a;
  }
  if (init?.method === "POST" && path === PATH_CLOUD_AGENT_GROUPS.replace("{id}", "gw_home")) {
    const g = { id: `g_new${ACCOUNT_LIST.groups.length}`, name: body().name ?? "" };
    ACCOUNT_LIST.groups.push(g);
    return g;
  }
  return undefined;
}
let wsGone = false;
let ctxFailed = false;
const workspace = (online: boolean): ChatWorkspace => ({ mapping: { id: "m_demo", scope: { kind: "project", id: "j:dev" }, binds: [{ conn: "c_demo", ws: "w_demo" }], conn: "c_demo", ws: "w_demo", owner: "u1", created: 0 }, level: "project", status: { online, checkedAt: 0, agents: [] } });
mockApi(MOCK_USERS[0]!, (path, init) => {
  const edited = editAccount(path, init);
  if (edited !== undefined) return edited;
  if (path === PATH_CLOUD_AGENT_GATEWAYS) return { gateways: GATEWAYS };
  if (path === PATH_CLOUD_AGENT_REGISTRY) return { rev: "r1", ttl: 86_400, gateways: GATEWAYS.map((g) => ({ ...g, role: "owner" })) };
  if (path === PATH_CLOUD_AGENT_WORKSPACE.replace("{id}", "gw_home")) return WORKSPACE;
  if (path === PATH_CLOUD_AGENT_WORKSPACE.replace("{id}", "gw_office")) return WORKSPACE_OFFICE;
  if (path === PATH_CLOUD_AGENT_ACCOUNTS.replace("{id}", "gw_home")) return ACCOUNT_LIST;
  const bm = /\/account-quotas\?ids=([^&]+)/.exec(path);
  if (bm) return QUOTA === "slow" ? new Promise<never>(() => undefined) : { quotas: decodeURIComponent(bm[1]!).split(",").map(quotaOf) };
  const qm = /\/accounts\/([^/]+)\/quota$/.exec(path);
  if (qm && path.startsWith(PATH_CLOUD_AGENT_ACCOUNT_QUOTA.slice(0, PATH_CLOUD_AGENT_ACCOUNT_QUOTA.indexOf("{")))) return QUOTA === "slow" ? new Promise<never>(() => undefined) : quotaOf(qm[1]!);
  if (path === PATH_CLOUD_AGENT_PROJECT_MESSAGES.replace("{id}", "gw_home").replace("{accountId}", "acc_hark").replace("{projectId}", "p_demo")) return { messages: LIVE_MSGS, hasMore: false };
  if (path === PATH_CLOUD_AGENT_PROJECTS.replace("{id}", "gw_home").replace("{accountId}", "acc_hark")) return { projects: [{ id: "p_demo", kind: "chat", title: "接入 Hark 2", activityAt: T0 }] };
  if (path === PATH_CLOUD_AGENT_RUNS.replace("{id}", "gw_home")) return { runs: [] };
  // 消息推送 (#745): &pushkey=1 已有一把 (只剩前缀); 生成回一把假明文
  if (path === PATH_KEYS && init?.method === "POST") return { id: "k_push", userId: "u1", name: "消息推送", prefix: "hxk_Pu5h", scopes: ["messages:send"], channels: [], ratePerMin: 120, created: T0, key: "hxk_Pu5hDemoKey0123456789abcdef", webhookSecret: "", webhookUrls: {} };
  if (path === PATH_KEYS) return { keys: q.get("pushkey") === "1" ? [{ id: "k_push", userId: "u1", name: "消息推送", prefix: "hxk_Pu5h", scopes: ["messages:send"], channels: [], ratePerMin: 120, created: T0 }] : [] };
  if (path.startsWith(`${PATH_KEYS}/`)) return { ok: true };
  if (path === PATH_CHAT_WORKSPACE.replace("{channel}", CHANNEL)) return !wsGone && (WS === "online" || WS === "offline") ? workspace(WS === "online") : { mapping: null };
  if (path === PATH_CHAT_CTX.replace("{channel}", CHANNEL)) {
    if (q.get("featured") === "wait" || q.get("tpls") === "wait") return new Promise<never>(() => undefined);
    // 模板切点出错: 在读与产品照常, 只有模板带原因 (重试后读到)
    if (q.get("tpls") === "fail" && !ctxFailed) return ((ctxFailed = true), { ...BOTS, templates: [], templatesError: "读取实例设置超时 (connectTemplates)" });
    return BOTS;
  }
  // 别的群先读过 (产品清单是实例设置, 随任意一个群的在读下发), 本群在读还没回来
  if (path === PATH_CHAT_CTX.replace("{channel}", OTHER_CHANNEL)) return BOTS;
  if (path === PATH_CTX_GRANTS && init?.method !== "POST") return { grants: issued ? [{ ...issued, ...(OPENED ? { opened: T0 - 20_000 } : {}) }] : [] };
  if (init?.method !== "POST") return undefined;
  if (q.get("slow") === "1") return new Promise<never>(() => undefined);
  if (path.endsWith("/proxy/rotate")) return q.get("rotatefail") === "1" ? Response.json({ error: "代理池里没有可用的 IP" }, { status: 502 }) : { ok: true };
  if ((JSON.parse(String(init.body ?? "{}")) as { name?: string }).name === SERVER_TAKEN) return Response.json({ error: AGENT_NAME_TAKEN, code: "conflict" }, { status: 409 });
  if (path === PATH_CTX_GRANTS && WS_FAIL && (JSON.parse(String(init.body ?? "{}")) as { workspace?: boolean }).workspace) {
    wsGone = WS_FAIL === 409;
    return Response.json({ error: "hxoad 请求失败", code: "upstream" }, { status: WS_FAIL });
  }
  if (path === PATH_CTX_GRANTS && q.get("deliverfail") === "1") return Response.json({ error: "网关没送到: Hark 拒绝了请求 (403)", code: "gateway" }, { status: 502 });
  if (path === PATH_CTX_GRANTS) {
    const target = (JSON.parse(String(init.body ?? "{}")) as { target?: { gateway: string; agentId: string; accountId?: string } }).target;
    const live = LIVE && target ? { target: { ...target, projectId: "p_demo" }, created: T0 - 45_000, delivered: T0 - 40_000 } : {};
    const grant: CtxGrant = { id: REF, name: "云 Agent", uid: "u", kind: "cloud-user", scope: { kind: "room", channel: CHANNEL }, perms: ["read", "listen", "send"], triggers: ["mention"], prefix: "hxc_demo", created: 0, expires: 0, ...live };
    issued = grant;
    return { grant, token: "hxc_demo", prompt: line("hxc_demo"), ...(LIVE && target ? { delivered: true } : {}) } satisfies CtxGrantIssued;
  }
  // 定时巡群选了账号 (#693): 服务端直送整段接入语, 带回送到的对话
  if (path === PATH_CHAT_AGENTS.replace("{channel}", CHANNEL)) {
    if (q.get("deliverfail") === "1") return Response.json({ error: "网关没送到: Hark 拒绝了请求 (403)", code: "gateway" }, { status: 502 });
    const target = (JSON.parse(String(init?.body ?? "{}")) as { target?: { gateway: string; agentId: string; accountId?: string } }).target;
    const live = LIVE && target ? { target: { ...target, projectId: "p_demo" }, created: T0 - 45_000, delivered: T0 - 40_000, ...(OPENED ? { opened: T0 - 20_000 } : {}) } : {};
    return { agent: { keyId: REF, sourceId: "s_demo", name: "云 Agent", reads: [CHANNEL], created: 0, ...live }, prompt: line("hxk_demo"), key: "hxk_demo", ...(LIVE && target ? { delivered: true } : {}) } satisfies OnboardResult;
  }
  return undefined;
});

// &tpls=wait: 先读别的群拿到产品清单, 再开本群 (本群在读一直不回, 只有模板区在读)
const primeFeatured = () =>
  new Promise<void>((done) => {
    const off = ctx.changed.on(() => ctx.featured() && (off(), done()));
    ctx.chatBots(OTHER_CHANNEL);
  });

export default function OnboardHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(async () => {
    projects.receive({ t: PROJECTS_FRAME, full: PLACED });
    if (q.get("tpls") === "wait") await primeFeatured();
    if (q.has("shut")) localStorage.setItem(targetShutStore(), JSON.stringify(q.get("shut")!.split(",").filter(Boolean).map((n) => `gw_home:${n}`)));
    setReady(true);
  }), []);
  useEffect(() => {
    if (!q.has("joined")) return;
    if (LIVE) {
      window.addEventListener("click", (e) => void ((e.target as HTMLElement).closest("[data-connect-make]") && setTimeout(() => link.frames.emit({ t: "agent_joined", channel: CHANNEL, ref: REF, name: "Hark 2" } satisfies AgentJoinedFrame as never), 3000)));
      return;
    }
    const fire = () => setTimeout(() => link.frames.emit({ t: "agent_joined", channel: CHANNEL, ref: REF, name: "恒心的云 Agent" } satisfies AgentJoinedFrame as never), 1000);
    window.addEventListener("click", (e) => void ((e.target as HTMLElement).closest("[data-connect-line] button") && fire()));
  }, []);
  useEffect(() => {
    const id = q.get("menu");
    if (!id || !ready) return;
    const t = setInterval(() => {
      const row = document.querySelector<HTMLElement>(id === "list" ? "[data-connect-target-list]" : `[data-connect-target-row$="/${id}"]`);
      if (!row) return;
      clearInterval(t);
      const r = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: r.left + r.width / 3, clientY: r.top + r.height / 2 }));
    }, 200);
    return () => clearInterval(t);
  }, [ready]);
  const family = q.get("family") === "local" ? "local" : "cloud";
  const product = FAMILY_PRODUCTS[family].find((p) => p === q.get("product"));
  const start: ConnectStart = { family, ...(q.get("tab") === "push" ? { push: true } : {}), mode: (q.get("mode") ?? "user") as CloudMode, ...(product ? { product } : {}), ...(q.get("task") ? { task: q.get("task")! } : {}), ...(q.get("via") === "copy" ? { via: "copy" as const } : {}), ...(q.get("push") === "1" ? { values: { mode: ["push"] } } : {}), ...(q.get("tpl") ? { template: q.get("tpl")! } : {}) };
  return <div className="h-screen w-full bg-background">{ready && <AgentConnect channel={CHANNEL} start={start} onClose={() => undefined} canPoll />}</div>;
}
