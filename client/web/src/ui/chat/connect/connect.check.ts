// 群里接入 Agent 的请求自测: node --import tsx client/web/src/ui/chat/connect/connect.check.ts (不进应用包)
import { connectCanRotate, connectRetryOf, CONNECT_RETRY, CONNECT_ROTATE_RETRY, AGENT_NAME_MAX, AGENT_NAME_TAKEN, CLOUD_PRODUCTS, CTX_TOGGLE, roomAgentNames, CONNECT_OPTIONS, CTX_PRODUCTS, agentBaseName, agentNameError, connectPollBody, connectSummary, connectTokenBody, connectValues, defaultAgentName, connectPlaceOf, connectChoiceText, connectScopeHint, connectTopicValues } from "@hx-aioa/protocol";
import { FEATURED_PRODUCTS, tokenKindOf, connectTargetName, connectTargetSections, connectTargetPath, connectTargetsOf, connectTargetDefault, CONNECT_TARGET_NOTE } from "@hx-aioa/protocol";
import { AGENT_KINDS, CONNECT_WORKSPACE, CONNECT_WORKSPACE_DEFAULT, CONNECT_WORKSPACE_NOTE, CONNECT_WORKSPACE_OFFLINE, connectNoteIsLimit, connectNoteOf, connectOptionsOf, connectWorkspaceOf, connectWsDegraded, connectWsReportText, offersWorkspace, workspaceIssueError, type ChatWorkspace } from "@hx-aioa/protocol";
import { CONNECT_QUOTA_ERROR, CONNECT_QUOTA_UNKNOWN, connectQuotaWarn, connectSendLabel, connectRoute, connectTaskOf } from "@hx-aioa/protocol";
import { CLOUD_QUOTA_TEXT, CONNECT_PROGRESS_STATUS, CONNECT_STEP_STATE_TEXT, cloudQuotaChip, cloudQuotaLeft, connectProgress, connectProgressLine, connectProgressStatus } from "@hx-aioa/protocol";
import { targetQuota } from "../info/model";
import { credOf, kindOf, kindOfSlot, productBrand, productOfSlot, productTags, slotOf, unused, type Cred } from "./connect-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

ok(kindOf("local", "poll") === "local", "本地 Agent 不看云的模式");
ok(kindOf("cloud", "user") === "cloud-user" && kindOf("cloud", "poll") === "cloud-poll", "云 Agent 两种模式");
// 任务框只属于定时巡群 (#779): 本地与用户触发接入后在群里 @ 它派活, 颁发请求不带任务
ok(connectTaskOf(connectRoute("local")) === null && connectTaskOf(connectRoute("cloud-user")) === null, "本地与用户触发没有任务框");
ok(connectTaskOf(connectRoute("cloud-poll"))?.required === true && connectTaskOf(connectRoute("cloud-poll", "push"))?.required === true, "定时巡群 (完整接入与仅推送) 任务必填");
ok(!("task" in connectTokenBody("cloud-user", "1001", "Grok", "grok")), "用户触发的颁发请求不带任务");

// 名称 (#586): 默认产品名, 避开群里已有的; 校验非空与长度
ok(agentBaseName("cloud-user", "hark") === "Hark" && agentBaseName("local", "codex") === "Codex" && agentBaseName("local", "other") === "本地 Agent", "默认名的底是产品名, 其他用种类名");
ok(defaultAgentName("Hark", []) === "Hark" && defaultAgentName("Hark", ["Hark", "Hark 2"]) === "Hark 3" && defaultAgentName("Hark", [" Hark "]) === "Hark 2", "重名加序号, 比较忽略首尾空白");
ok(same(roomAgentNames({ bots: [{ label: "Hark" }], agents: [{ name: "巡群" }] }), ["Hark", "巡群"]), "只看本群: 在读的令牌名与本群定时巡群, 我在别的群的令牌不算");
ok(agentNameError("Hark") === "" && agentNameError("  ") !== "" && agentNameError("字".repeat(AGENT_NAME_MAX + 1)) !== "" && agentNameError("字".repeat(AGENT_NAME_MAX)) === "", "名称非空, 不超过上限");
const room = roomAgentNames({ bots: [{ label: "Hark" }], agents: [{ name: "早报" }] });
ok(agentNameError(" hark ", room) === AGENT_NAME_TAKEN && agentNameError("早报", room) === AGENT_NAME_TAKEN && agentNameError("Hark 2", room) === "", "与群里已有的 Agent 重名: 去首尾空白, 不分大小写");
ok(defaultAgentName("HARK", room) === "HARK 2", "默认名按同一规则避开重名");
ok(CTX_TOGGLE === "允许成员接入的 Agent 读取", "群管理开关只说它管到的那一类");

// 高级设置 (#586): 一张表两端画, 默认值即上限, 取值随请求提交
ok(same(CONNECT_OPTIONS.local.map((o) => o.id), ["perms", "mention", "ttl"]) && same(CONNECT_OPTIONS["cloud-poll"].map((o) => o.id), ["mode"]), "令牌两种: 权限, 谁能 @, 有效期; 定时巡群: 接法");
ok(same(connectValues("cloud-user", { perms: [] }).perms, ["read", "listen", "send"]) && same(connectValues("local", { mention: ["x"] }).mention, ["self"]), "权限至少一项, 认不出的值回默认");
ok(connectSummary("local") === "权限 读消息 被 @ 时开工 发消息 · 谁能 @ 它 只有我 · 有效期 默认", "收起时一句摘要");
ok(same(connectTokenBody("local", "1001", " Codex ", "codex"), { kind: "local", name: "Codex", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], mention: { mode: "self" }, product: "codex" }), "本地 Agent: 名称, 范围本群, 默认权限与 @, 有效期跟随设置");
ok(same(connectTokenBody("cloud-user", "1001", "Grok 2", "grok", { perms: ["send", "read"], mention: ["all"], ttl: ["7"] }), { kind: "cloud-user", name: "Grok 2", scope: { kind: "room", channel: "1001" }, perms: ["read", "send"], mention: { mode: "all" }, ttlDays: 7, product: "grok" }), "用户触发: 高级设置随请求");
ok(same(connectPollBody("1001", "早报", " 整理帖子 ", "hark", { mode: ["push"] }), { name: "早报", reads: ["1001"], mode: "push", task: "整理帖子", product: "hark" }), "定时巡群: 名称, 接法, 每轮任务");

ok(slotOf("local", null) === null && slotOf("local", "kiro") === "local:kiro" && slotOf("cloud-poll", "manus") === "cloud-poll:manus", "没点产品就没有表单; 每种 Agent 按产品各一格");
ok(productOfSlot("local:kiro") === "kiro" && kindOfSlot("cloud-poll:hark") === "cloud-poll" && productOfSlot("cloud-user:chatgpt") === "chatgpt", "格子反查种类与产品");
ok([...CTX_PRODUCTS, ...CLOUD_PRODUCTS].filter((p) => p !== "other").every((p) => productBrand(p)), "除了 其他, 本地与云的每个产品都有品牌图标");
ok(productTags("cloud").at(-1)?.value === "other" && productTags("local").at(-1)?.value === "other" && productTags("cloud")[0]?.label === "Hark", "两边的 其他 都只在最后兜底; 云按协议顺序");
// #589: 弹窗只单独展示协议 FEATURED_PRODUCTS, 其余归进 其他; 清单里的 id 不删, 分类照旧, 显示用通用图标
ok(same(productTags("cloud").map((t) => t.value), [...FEATURED_PRODUCTS.cloud, "other"]) && same(productTags("local").map((t) => t.value), [...FEATURED_PRODUCTS.local, "other"]), "tag 只有单独展示的产品加 其他");
ok(same(productTags("cloud").map((t) => t.label), ["Hark", "Grok Bot", "Meta Muse", "其他云 Agent"]) && productTags("local").at(-1)?.label === "其他本地 Agent", "主人在 #589 勾的云 Agent, 两边的 其他 分别叫 其他云 Agent / 其他本地 Agent");
// 实例设置 connectFeatured 换了清单: tag 与头像都照它, 默认之外的产品也能单独展示
const mine = { local: ["gemini"], cloud: ["manus", "hark"] } as const;
ok(same(productTags("cloud", mine).map((t) => t.value), ["manus", "hark", "other"]) && same(productTags("local", mine).map((t) => t.value), ["gemini", "other"]), "tag 照实例设置的清单");
ok(tokenKindOf(undefined, "manus") === "cloud-user" && tokenKindOf(undefined, "kiro") === "local", "没单独展示的产品仍按清单分云与本地");
ok(productBrand("chatgpt") === "codex" && productBrand("muse") === "meta" && productBrand("dsh") === "deepseek" && productBrand("other") === null, "不同名的品牌标");
const a: Cred = { slot: "local:codex", ref: "ctx_a", line: "x", copied: true };
const b: Cred = { slot: "cloud-user:hark", ref: "ctx_b", line: "y", copied: false };
ok(same(unused([a, b, undefined]), [b]), "只收回没复制过的");
ok(credOf([a, b], "ctx_b") === b && !credOf([a], "k1"), "帧按 ref 对上");

// 同时接入工作区 (#612 P8): 只给用户触发 + 群有映射; 带 workspace 时不带有效期, Hark 只有读与发 (归档); 标注与出错文案
const wsOf = (online: boolean) => ({ mapping: { id: "m1", scope: { kind: "project", id: "j:dev" }, binds: [{ conn: "c1", ws: "w1" }], conn: "c1", ws: "w1", owner: "u1", created: 1 }, level: "project", status: { online, checkedAt: 1, agents: [] } }) as ChatWorkspace;
ok(connectWorkspaceOf(null) === "none" && connectWorkspaceOf({ mapping: null }) === "none" && connectWorkspaceOf(wsOf(true)) === "online" && connectWorkspaceOf(wsOf(false)) === "offline", "映射三态, 读不到按没有");
ok(offersWorkspace("cloud-user", "online") && offersWorkspace("cloud-user", "offline") && !offersWorkspace("cloud-user", "none") && !offersWorkspace("local", "online") && !offersWorkspace("cloud-poll", "online"), "只有用户触发的云 Agent 且有映射才出这一行, 离线也出 (带警告)");
ok(CONNECT_WORKSPACE === "同时接入工作区" && CONNECT_WORKSPACE_DEFAULT, "开关默认开");
ok(!AGENT_KINDS["cloud-user"].line.includes("用完就失效") && AGENT_KINDS["cloud-user"].line.includes("范围内的群都能用") && CONNECT_WORKSPACE_NOTE === "一句话里同时给两份登录: 读本群消息, 也进映射的代码工作区; 开着时两把都不过期, 吊销一次一起收回", "用户触发不再说 用完就失效 (#723: 令牌按有效期, 范围内的群都能 @), 开关说明只说两把都不过期");
ok(same(connectOptionsOf("cloud-user", "grok", true).map((o) => o.id), ["perms", "mention"]) && same(connectOptionsOf("cloud-user", "hark", true).map((o) => o.id), []) && same(connectOptionsOf("cloud-user", "hark").map((o) => o.id), ["ttl"]) && same(connectOptionsOf("cloud-user", "grok").map((o) => o.id), ["perms", "mention", "ttl"]), "接工作区去掉有效期; Hark 接不接都去掉权限与谁能 @ (#635)");
ok(same(connectTokenBody("cloud-user", "1001", "Hark", "hark", { perms: ["read", "listen", "send"], mention: ["all"] }).perms, ["read", "send"]) && connectTokenBody("cloud-user", "1001", "Hark", "hark", { mention: ["all"] }).mention?.mode === "self", "Hark 不接工作区也只有读与发, 谁能 @ 固定只有我 (#635)");
ok(connectSummary("cloud-user", {}, "grok", true) === "权限 读消息 被 @ 时开工 发消息 · 谁能 @ 它 只有我", "摘要随项变");
ok(connectSummary("cloud-user", {}, "hark") === "有效期 默认", "Hark 不接工作区: 摘要只剩有效期 (#635)");
ok(same(connectTokenBody("cloud-user", "1001", "Grok", "grok", { ttl: ["7"] }, true), { kind: "cloud-user", name: "Grok", scope: { kind: "room", channel: "1001" }, perms: ["read", "listen", "send"], mention: { mode: "self" }, product: "grok", workspace: true }), "接工作区: 带 workspace, 不带有效期");
ok(same(connectTokenBody("cloud-user", "1001", "Hark", "hark", { perms: ["send", "read"] }, true).perms, ["read", "send"]), "Hark 接工作区只有读与发 (归档), 同服务端");
ok(connectTokenBody("local", "1001", "Codex", "codex", {}, true).workspace === undefined, "本地 Agent 不带 workspace");
ok(connectNoteOf("cloud-user", "hark") === "在 Hark 对话里发需求, 它在那里回复" && connectNoteOf("cloud-user", "grok") === "接入后在群里 @ 它下指令" && connectNoteOf("local", "codex") === "接入后在群里 @ 它下指令", "Hark 标在 Hark 对话里发需求, 其他用户触发与本地 Agent 写在群里 @ 它 (#779)");
ok(connectNoteIsLimit("cloud-user", "hark") && !connectNoteIsLimit("cloud-user", "grok") && !connectNoteIsLimit("local", "codex"), "只有 Hark 的说明画成提示条");
// #926: 有跳过项才提示, 逐项写名字与原因
const wsItems = [{ name: "主仓", state: "linked" as const }, { name: "HX-Home", state: "skipped" as const, reason: "建不了连接令牌: 工作区不在了" }];
ok(connectWsDegraded(wsItems) && !connectWsDegraded([wsItems[0]!]) && !connectWsDegraded(undefined), "只有跳过项才算降级");
ok(connectWsReportText(wsItems) === "工作区没全接上, Agent 已照常接入: 主仓 已接入; HX-Home 已跳过 (建不了连接令牌: 工作区不在了)", "逐项写名字与原因");
ok(workspaceIssueError(502)?.includes("hxoad") && workspaceIssueError(409)?.includes("映射") && workspaceIssueError(500) === null, "502 / 409 就地说明, 其他照服务端原话");
ok(connectCanRotate("网关没送到: Hark 拒绝了请求 (403)", { accountId: "a" }) && !connectCanRotate("网关没送到: x", {}) && !connectCanRotate("别的错", { accountId: "a" }), "网关没送到且有账号才给换 IP 再接入 (#651)");
ok(connectRetryOf("网关没送到: x", { accountId: "a" }) === "rotate" && connectRetryOf("工作区服务没连上", { accountId: "a" }) === "retry" && connectRetryOf("", { accountId: "a" }) === null && connectRetryOf("别的错") === null, "失败后只有一个重试入口: 网关没送到换 IP, 别的重试接入, 没选账号不变 (#654 盲审)");
ok(CONNECT_RETRY === "重试接入" && CONNECT_ROTATE_RETRY === "换一个可用 IP 再接入", "重试按钮的字两端同一份");
ok(workspaceIssueError(502, "gateway", "网关没送到: x") === null && workspaceIssueError(502, "hxoa", "隧道连不上")!.endsWith("原因: 隧道连不上"), "别的 502 照原话, hxoa 的带原因 (#649)");
ok([CONNECT_WORKSPACE_OFFLINE, workspaceIssueError(502)!, workspaceIssueError(409)!].every((s) => s.includes(`「${CONNECT_WORKSPACE}」`) && !s.includes("这一行")), "离线警告与出错都用开关名称呼它");

// 接哪个账号 (#640): 按网关列出, 单个直接选, 多个按同名; 选了的 Hark 走网关只读
{
  const ts = connectTargetsOf([{ id: "g1", name: "家里", agents: [{ id: "a1", name: "Hark", accountId: "c1", accountName: "Hark 账号", accountEmail: "hark@example.com" }, { id: "a2", name: "Grok" }] }]);
  ok(ts.length === 2 && ts[0]!.target.accountId === "c1" && !("accountId" in ts[1]!.target), "候选带网关, Agent 与账号");
  ok(ts[0]!.accountName === "Hark 账号" && ts[0]!.accountEmail === "hark@example.com" && !("accountEmail" in ts[1]!), "候选带账号名与邮箱, 没有就不编");
  ok(connectTargetDefault(ts, "hark") === "g1/a1" && connectTargetDefault(ts, "别的") === "" && connectTargetDefault(ts.slice(1), "x") === "g1/a2", "默认: 单个直接选, 否则同名");
  const b = connectTokenBody("cloud-user", "1001", "Hark", "hark", {}, false, ts[0]!.target);
  ok(same(b.perms, ["read"]) && b.target?.agentId === "a1", "选了账号的 Hark 只读并带目标");
  ok(!connectTokenBody("local", "1001", "x", undefined, {}, false, ts[0]!.target).target, "本地 Agent 不带目标");
  ok(connectNoteOf("cloud-user", "hark", true) === CONNECT_TARGET_NOTE, "选了账号的 Hark 提示改成发到新对话");
}
// 选了账号后的名称 (#645): 默认账号名, 群里重名加序号
ok(connectTargetName({ label: "Hark 工作号" }, []) === "Hark 工作号" && connectTargetName({ label: "Hark" }, ["Hark"]) !== "Hark", "名称跟账号名, 重名避开");
// 候选按插件分组分段, 管理跳到那个账号 (#647)
{
  const mk = (v: string, groupName?: string) => ({ value: v, gateway: "g", gatewayName: "家", label: v, target: { gateway: "g", agentId: v, accountId: `a${v}` }, ...(groupName ? { groupName } : {}) });
  const secs = connectTargetSections([mk("1"), mk("2", "工作"), mk("3", "备用"), mk("4", "工作")], ["备用", "工作"]);
  ok(secs.map((x) => `${x.name}:${x.items.length}`).join(",") === "备用:1,工作:2,未分组:1", "分组照插件顺序, 未分组在最后");
  ok(connectTargetSections([mk("1"), mk("2")]).length === 1 && connectTargetSections([mk("1")])[0]!.name === "", "没分组只有一段");
  ok(connectTargetPath({ gateway: "g", agentId: "b", accountId: "a", projectId: "p" }).join("/") === "g/a/p" && connectTargetPath({ gateway: "g", agentId: "b" }).join("/") === "g", "跳到账号与对话");
}
// 账号额度徽标 (#653, 切点 ui.connect.quota): 与云 Agent 插件同一算法, 读中 / 取不到 / 出错 / 没给 / 有剩余各有一态
{
  const m = (used: number, limit = 100, percent?: number) => ({ id: `m${used}`, label: "额度", used, limit, unit: "token" as const, ...(percent !== undefined ? { percent } : {}) });
  ok(cloudQuotaChip(undefined).state === "loading" && cloudQuotaChip(null).state === "missing" && cloudQuotaChip(null).text === CLOUD_QUOTA_TEXT.missing, "还没取到是读中, 请求失败是取不到");
  ok(same(cloudQuotaChip({ accountId: "a", meters: [], error: "403" }), { state: "error", text: CLOUD_QUOTA_TEXT.error, tone: "danger", title: "403" }), "云端回错: 红色, 原因放悬停");
  ok(cloudQuotaChip({ accountId: "a", meters: [] }).state === "empty", "云端没给额度");
  ok(cloudQuotaLeft({ accountId: "a", meters: [m(20), m(70)] }) === 30 && cloudQuotaLeft({ accountId: "a", meters: [m(5, 10)] }) === 50, "最紧的那项; 没给百分比按用量 / 上限算");
  ok(cloudQuotaLeft({ accountId: "a", meters: [m(0, 0, 40)] }) === 60, "百分比口径的不看上限 (旧算法只认 limit > 0)");
  const chip = (used: number) => cloudQuotaChip({ accountId: "a", meters: [m(used)] });
  ok(chip(28).tone === "success" && chip(70).tone === "warning" && chip(90).tone === "danger" && chip(28).text === "剩 72%", "分档同插件: 30 以下黄, 10 以下红");
  ok(targetQuota([{ accountId: "a", meters: [m(40)] }], "a") === "剩 60%" && targetQuota([], "a") === CLOUD_QUOTA_TEXT.missing && targetQuota([{ accountId: "a", meters: [], error: "x" }], "a") === CLOUD_QUOTA_TEXT.error, "群资料候选的额度字同一算法");
}
// 接入进度 (#653, 切点 ui.connect.progress): 五步, 第一步没完成的进行中, 失败停在那一步, 完成的带时间与依据
{
  const st = (x: Parameters<typeof connectProgress>[0]) => connectProgress(x).map((s) => s.state).join(",");
  ok(st({ issuing: true }) === "active,pending,pending,pending,pending", "颁发中: 第 1 步进行中");
  const fail = connectProgress({ err: "网关没送到: Hark 拒绝了请求 (403)" });
  ok(fail.map((s) => s.state).join(",") === "revoked,failed,pending,pending,pending" && fail[1]!.basis.startsWith("网关没送到"), "送不到: 停在第 2 步, 依据是服务端原话");
  ok(CONNECT_STEP_STATE_TEXT[fail[0]!.state] === "已收回" && fail[0]!.basis.includes("已收回"), "第 1 步已收回: 状态字与依据一致, 不打完成");
  ok(connectProgressStatus(fail) === CONNECT_PROGRESS_STATUS.failed && connectProgressStatus(connectProgress({ issuing: true })) === CONNECT_PROGRESS_STATUS.active, "账号条状态跟进度");
  ok(connectProgressLine(fail, 0) === "经网关送达接入说明失败", "头上写哪一步失败");
  const g = { id: "ctx_1", created: 1000, delivered: 2000, target: { gateway: "g", agentId: "a", accountId: "acc", projectId: "p" } };
  const s1 = connectProgress({ grant: g, replies: [1500] });
  ok(s1.map((s) => s.state).join(",") === "done,done,active,pending,pending" && s1[0]!.basis === "授权 ctx_1" && s1[1]!.basis.includes("对话 p"), "送达前的旧消息不算回复");
  ok(connectProgressLine(s1, 7000) === "正在等: Agent 回复 / 处理 · 已等 5 秒", "等哪一步, 从上一步完成算起已等多久");
  ok(st({ grant: g, replies: [], status: "working" }) === "done,done,done,active,pending", "账号工作中也算在处理");
  ok(st({ grant: { ...g, opened: 4000 }, replies: [3000] }) === "done,done,done,done,active", "服务端记了打开接入链接");
  ok(st({ grant: { ...g, opened: 4000 }, replies: [3000], joinedAt: 5000 }) === "done,done,done,done,done" && connectProgressLine(connectProgress({ grant: { ...g, opened: 4000, joined: 5000 }, replies: [3000] }), 9000) === "已接入" && connectProgressStatus(connectProgress({ grant: { ...g, opened: 4000, joined: 5000 }, replies: [3000] })) === CONNECT_PROGRESS_STATUS.done, "agent_joined 或授权 joined 后全部完成");
  ok(st({ grant: { ...g, opened: 4000 } }) === "done,done,active,done,pending", "完成的步不因前一步没完成而变成等待");
}
// 交互评审 (#695): 直接发送按钮写明发到哪; 选中账号额度低于 30% 或出错时提醒; 高级设置摘要不写内部用语
{
  const used = (p: number) => cloudQuotaChip({ accountId: "a", meters: [{ id: "d", label: "今日额度", used: p, limit: 100, unit: "token", percent: p }] });
  ok(connectSendLabel("Hark") === "发送到 Hark", "直接发送的按钮写明发到哪个产品");
  ok(connectQuotaWarn(used(80)).includes("只剩 20%") && connectQuotaWarn(used(41)) === "", "额度低于 30% 才提醒");
  ok(connectQuotaWarn(used(92)).startsWith("这个账号已用 92%, 超过 85% 不算可用, 自动派不会选它"), "已用超过 85% 与派活同一条线 (#1929)");
  ok(connectQuotaWarn(cloudQuotaChip({ accountId: "a", meters: [], error: "403" })) === CONNECT_QUOTA_ERROR && connectQuotaWarn(cloudQuotaChip(null)) === CONNECT_QUOTA_UNKNOWN && connectQuotaWarn(cloudQuotaChip({ accountId: "a", meters: [] })) === CONNECT_QUOTA_UNKNOWN && connectQuotaWarn(cloudQuotaChip(undefined)) === "", "额度出错与读不出提醒 (不当可用, #1795), 读中不提醒");
  ok(connectSummary("cloud-poll", {}) === "干活方式 读群并发言" && connectSummary("cloud-poll", { mode: ["push"] }) === "干活方式 仅推送", "定时巡群的高级设置摘要用面向主人的说法");
}
{
  // 范围 (#723): 只列群所在的层级, 选了就按它颁发, 层级没有退回本群
  const place = { project: "j:dev" as const, workspace: "w:team" as const };
  const view = { projects: [{ id: "j:dm", workspace: "", builtin: "dm" as const, chats: [{ channel: "1001" }] }, { id: "j:dev", workspace: "w:team", chats: [{ channel: "1001", domain: "fe" }, { channel: "1002" }] }] };
  const p1 = connectPlaceOf(view as never, "1001");
  ok(p1.project === "j:dev" && p1.workspace === "w:team" && p1.domain === "d:fe" && connectPlaceOf(view as never, "1002").domain === undefined && same(connectPlaceOf(view as never, "9"), {}), "群所在的域, 项目, 工作区; 私聊项目不算");
  // 层级名与群数 (#723 评审): 选项写 "本域 · 前端 · 1 个群", 工作区数整个工作区的群
  const named = { workspaces: [{ id: "w:team", name: "HX-OA" }], projects: [view.projects[0], { ...view.projects[1], name: "开发组", domains: [{ id: "fe", name: "前端", ord: 0 }] }, { id: "j:qa", workspace: "w:team", name: "测试组", domains: [], chats: [{ channel: "1201" }] }] };
  const pn = connectPlaceOf(named as never, "1001");
  ok(same(pn.names, { workspace: "HX-OA", project: "开发组", domain: "前端" }) && same(pn.rooms, { project: 2, workspace: 3, domain: 1 }), "层级名与群数");
  const sc = connectOptionsOf("cloud-user", "hark", false, pn)[0]!;
  ok(sc.wrap === true && same(sc.choices.map(connectChoiceText), ["本群", "本域 · 前端 · 1 个群", "本项目 · 开发组 · 2 个群", "本工作区 · HX-OA · 3 个群"]), "范围选项带层级名与群数, 画成换行标签");
  ok(connectSummary("cloud-user", {}, "hark", false, pn).startsWith("范围 本群 · "), "摘要只写选项名");
  ok(connectScopeHint("room", pn) === null && connectScopeHint("project", pn)?.warn === false && connectScopeHint("project", pn)!.text.startsWith("本项目「开发组」的 2 个群都能 @ 它; 它会按需读范围内别的群") && connectScopeHint("project", pn)!.text.includes("最多 3 个群同时干活, 其余排队"), "选了项目: 能在哪些群 @, 会读别的群, 最多 3 群并行");
  const wh = connectScopeHint("workspace", pn)!;
  ok(wh.warn && wh.text.startsWith("影响 3 个群: 本工作区「HX-OA」的 3 个群都能 @ 它"), "本工作区是警告, 写影响多少群");
  ok(connectScopeHint("domain", place) === null, "群不在域里, 选本域也没有说明");
  const opt = connectOptionsOf("cloud-user", "hark", false, place);
  ok(opt[0]!.id === "scope" && same(opt[0]!.choices.map((c) => c.label), ["本群", "本项目", "本工作区"]), "范围在高级设置最前, 没有域就不列本域");
  ok(connectOptionsOf("cloud-user", "hark", false).every((o) => o.id !== "scope") && connectOptionsOf("cloud-poll", undefined, false, place).every((o) => o.id !== "scope"), "只有本群或定时巡群时不出范围");
  ok(same(connectTokenBody("cloud-user", "1002", "Hark", "hark", { scope: ["project"] }, false, undefined, place).scope, { kind: "project", id: "j:dev" }), "选本项目按项目颁发");
  ok(same(connectTokenBody("cloud-user", "1002", "Hark", "hark", { scope: ["domain"] }, false, undefined, place).scope, { kind: "room", channel: "1002" }), "群不在域里退回本群");
  ok(connectSummary("cloud-user", { scope: ["workspace"] }, "hark", false, place).startsWith("范围 本工作区 · "), "摘要带范围");
}
// 从议题里打开 (#844): 范围多 本议题 并默认选它, 按群加议题颁发; 群里打开没有这一项
{
  const topic = { ...connectPlaceOf({ projects: [] }, "1003"), topic: { id: 42, title: "登录页白屏" } };
  const scope = connectOptionsOf("cloud-user", "grok", false, topic).find((o) => o.id === "scope");
  ok(same(scope?.choices.map((c) => c.value), ["topic", "room"]) && same(scope?.initial, ["topic"]), "议题里: 本议题 (默认) 与 本群");
  ok(connectChoiceText(scope!.choices[0]!) === "本议题 · 登录页白屏", "本议题带议题名");
  ok(same(connectTokenBody("cloud-user", "1003", "Grok", "grok", connectTopicValues(topic), false, undefined, topic).scope, { kind: "room", channel: "1003", topic: 42 }), "按群加议题颁发");
  ok(same(connectTokenBody("cloud-user", "1003", "Grok", "grok", { scope: ["topic"] }).scope, { kind: "room", channel: "1003" }), "群里没有议题时退回本群");
  ok(connectSummary("cloud-user", connectTopicValues(topic), "grok", false, topic).startsWith("范围 本议题 · "), "摘要写本议题");
  ok(connectScopeHint("topic", topic)?.text.includes("登录页白屏") === true, "选本议题时说清只读这个议题");
  ok(connectNoteOf("cloud-user", "grok", false, true) === "接入后在议题里 @ 它下指令", "选本议题时写在议题里 @ 它");
  ok(!connectOptionsOf("cloud-user", "grok", false, connectPlaceOf({ projects: [] }, "1003")).some((o) => o.id === "scope"), "群里打开不出范围");
}
console.log(`connect.check: ${n} 项通过`);
