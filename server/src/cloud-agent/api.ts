import {
  type CloudMessage,
  PATH_CLOUD_AGENT_ACCOUNT,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECTS,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECT,
  PATH_CLOUD_AGENT_ACCOUNT_WATCH,
  PATH_CLOUD_AGENT_ACCOUNT_QUOTA,
  PATH_CLOUD_AGENT_ACCOUNT_QUOTAS,
  QUERY_CLOUD_AGENT_ACCOUNT_IDS,
  CLOUD_QUOTA_BATCH_MAX,
  type CloudAccountQuotas,
  PATH_CLOUD_AGENT_ACCOUNTS,
  PATH_CLOUD_AGENT_RUNS,
  PATH_CLOUD_AGENT_STOP,
  CLOUD_AGENT_UNGROUPED,
  CLOUD_AGENT_MESSAGE_LIMIT,
  CLOUD_AGENT_MAX_MESSAGE_LIMIT,
  CLOUD_AGENT_PLUGIN,
  PATH_CLOUD_AGENT_AGENT,
  PATH_CLOUD_AGENT_AGENTS,
  PATH_CLOUD_AGENT_DIRECT,
  PATH_CLOUD_AGENT_GATEWAY,
  PATH_CLOUD_AGENT_GATEWAYS,
  PATH_CLOUD_AGENT_GROUP,
  PATH_CLOUD_AGENT_GROUPS,
  PATH_CLOUD_AGENT_HEALTH,
  PATH_CLOUD_AGENT_MEDIA,
  QUERY_CLOUD_AGENT_MEDIA_ACCOUNT,
  QUERY_CLOUD_AGENT_MEDIA_REF,
  QUERY_CLOUD_AGENT_BEFORE,
  PATH_CLOUD_AGENT_MESSAGES,
  PATH_CLOUD_AGENT_NOTIFY,
  PATH_CLOUD_AGENT_PROJECTS,
  PATH_CLOUD_AGENT_PROJECT_MESSAGES,
  PATH_CLOUD_AGENT_QUOTA,
  PATH_CLOUD_AGENT_REGISTRY,
  PATH_CLOUD_AGENT_REPLY,
  PATH_CLOUD_AGENT_WATCH,
  PATH_CLOUD_AGENT_WATCHES,
  PATH_CLOUD_AGENT_WORKSPACE,
  QUERY_CLOUD_AGENT_WATCH,
  isCloudAgentCursor,
  isCloudAgentId,
  isCloudAgentRef,
  parseCloudAgentAgentPatch,
  parseCloudAgentGateway,
  parseCloudAgentGroup,
  parseCloudAgentNotify,
  parseCloudAgentRename,
  parseCloudAgentText,
  parseCloudAgentWorkspacePatch,
  QUERY_CLOUD_AGENT_RAW,
} from "@hx-aioa/protocol";
import { withBridged } from "./bridge-runs";
import { accountFaces, agentFaces } from "../avatar/gateway";
import { baseOf } from "../api-chats";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, ERR_NOT_FOUND, GET, PATCH, POST } from "../constants";
import { type Handler, type ReqCtx, ROOM, type Route, route } from "../core";
import { ApiFail, clampInt, etagged, fail, json, pathParam, readJson } from "../http";
import { personOf } from "../plugins/who";
import type { PluginContext } from "../plugins/sdk/types";
import { quotaSeen } from "../ctx/quota-watch";
import { HEADER_GW_FILL } from "../ctx/agents-route";
import { withGwHits } from "./gw-prefetch";
import { quotaHits, quotaNext } from "./quota-worker";
import { HEADER_GW_NEXT } from "../ctx/agents-next";
import { accountProxy, batchAccountQuota, cachedAccountQuota, createProject, deleteProject, listAccounts, patchAccount, rotateProxy, stopProject, watchAccount } from "./account-ops";
import type { CloudAgentService, MessageScope } from "./service";
import { proxyMedia } from "./media";
import { rememberQuota } from "./quota-known";
import { notifyRunning } from "./notify";
import type { CloudAgentHub } from "./plugin";
import { repliedRuns } from "./render";
import { syncRun } from "./watch";
import { notifyPending, registryOf } from "./registry";
import { parseCloudAgentRunsIn, type CloudRunIn } from "@hx-aioa/protocol";

/** 请求方账号自己的接入 (#200 起按账号独享); 启用门控由宿主统一做 (看调用者账号的启用)。 */
// 会话卡上我那段与卡尾小字引用发出的话最多几个字, 与回调提醒一致
const RUN_QUOTE_MAX = 80;
const ON = "1";
const hubOf = (c: ReqCtx) => c.core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub;
const svcOf = (c: ReqCtx): CloudAgentService => hubOf(c).of(personOf(c.core, c.who) ?? "");
// 只有账号本人 (主人或子号) 能用: 访问令牌等于远端服务的控制权, 不开放给 Agent 的 key
const r = (method: string, path: string, h: Handler) => route(method, path, ROOM, (c) => (personOf(c.core, c.who) ? h(c) : fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN)));
const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const OK = { ok: true };
const TITLE_MAX = 80;

/** 路径里的接入 id 与远端 id 都先校验 (编码与字符集), 不合法 400, 不打远端。 */
function quotaIds(c: ReqCtx): string[] {
  const ids = [...new Set((c.url.searchParams.get(QUERY_CLOUD_AGENT_ACCOUNT_IDS) ?? "").split(",").filter(Boolean))];
  if (!ids.length || ids.length > CLOUD_QUOTA_BATCH_MAX || !ids.every(isCloudAgentRef)) throw bad(`ids 要 1 到 ${CLOUD_QUOTA_BATCH_MAX} 个账号 id, 逗号分隔`);
  return ids;
}

// 一批账号 (#1571): 照单个接口逐个取, 同时最多 CLOUD_QUOTA_BATCH_CONCURRENCY 个打网关; 单个失败记在它自己那一项, 不拖垮整批
async function accountQuotas(c: ReqCtx): Promise<Response> {
  const id = gw(c);
  const ids = quotaIds(c);
  const svc = svcOf(c);
  const quotas = await batchAccountQuota(svc, id, ids, (q) => void quotaSeen(c.core, svc.uid, id, [q]).catch(() => undefined));
  return json({ quotas } satisfies CloudAccountQuotas);
}

function gw(c: ReqCtx): string {
  const id = pathParam(c.params, 0);
  if (!isCloudAgentId(id)) throw bad("接入 id 不合法");
  return id;
}
function ref(c: ReqCtx, i: number, name: string): string {
  const v = pathParam(c.params, i);
  if (!isCloudAgentRef(v)) throw bad(`${name} 只能包含字母, 数字, . _ : -, 最长 128`);
  return v;
}
function query(c: ReqCtx, name: string): string | undefined {
  const v = c.url.searchParams.get(name);
  if (v === null || v === "") return undefined;
  if (!isCloudAgentRef(v)) throw bad(`${name} 不合法`);
  return v;
}
/** accountId 与 projectId 要么都给 (直接取那个会话), 要么都不给 (取 Agent 当前的消息)。 */
function scope(c: ReqCtx): MessageScope {
  const accountId = query(c, "accountId");
  const projectId = query(c, "projectId");
  if (!accountId !== !projectId) throw bad("accountId 与 projectId 要一起给");
  return accountId && projectId ? { accountId, projectId } : {};
}
async function body<T>(c: ReqCtx, parse: (raw: unknown) => T | string): Promise<T> {
  const v = parse(await readJson(c.req));
  if (typeof v === "string") throw bad(v);
  return v;
}
const limitOf = (c: ReqCtx) => clampInt(c.url.searchParams.get("limit"), CLOUD_AGENT_MESSAGE_LIMIT, CLOUD_AGENT_MAX_MESSAGE_LIMIT) || CLOUD_AGENT_MESSAGE_LIMIT;

// 后台提醒是主人的开关 (#187): ?watch=1 兼容旧客户端, 没开提醒时先开并登记这条发送; 不再排闹钟
async function reminded<T extends { messageId?: string; accountId?: string; projectId?: string }>(c: ReqCtx, sent: T, w: { gateway: string; agentId?: string; text: string }): Promise<T> {
  if (!sent.messageId) return sent;
  const svc = svcOf(c);
  if (c.url.searchParams.get(QUERY_CLOUD_AGENT_WATCH) === "1") {
    if (!svc.notifyState(w.gateway).enabled) await svc.setNotify(w.gateway, true, baseOf(c.url));
    svc.recordSent(w.gateway, { messageId: sent.messageId, agentId: w.agentId, accountId: sent.accountId, projectId: sent.projectId, text: w.text });
  }
  if (svc.notifyState(w.gateway).enabled) await runningCards(c, svc, w.gateway, [{ ...sent, messageId: sent.messageId, agentId: w.agentId, text: w.text }]);
  return sent;
}

// 开着回调提醒的: 先在通知群这个会话的卡上接一段 (不常驻, #1149 #1835), 回调落定时原地换成结果; 发不出提醒不影响发送
async function runningCards(c: ReqCtx, svc: CloudAgentService, gateway: string, runs: CloudRunIn[]): Promise<void> {
  for (const r of runs) {
    const link = { gateway, accountId: r.accountId, projectId: r.projectId };
    await notifyRunning(c.core, svc.uid, { gateway, agentId: r.agentId ?? "", accountId: r.accountId, projectId: r.projectId, messageId: r.messageId }, r.agentId || "云端", r.text.slice(0, RUN_QUOTE_MAX), link).catch((e) => console.error("云 Agent 进行中提醒失败:", e));
  }
  // 回调只覆盖上游认定的那一条回复 (#685): 定时跟进把这一轮后面的消息也收进卡片
  await hubOf(c).arm();
}

// 回调没到的运行 (#685): 用打开会话取到的这页消息重画卡片 (开着提醒时), 回完了就落定; 不然 "运行中" 一直挂到超时
async function reconcile(c: ReqCtx, id: string, list: CloudMessage[], accountId: string, projectId: string): Promise<void> {
  const svc = svcOf(c);
  const notify = svc.notifyState(id).enabled;
  for (const d of repliedRuns(await svc.runs(id), list, accountId, projectId)) {
    const row = notify ? await svc.sentOf(id, d.messageId) : undefined;
    if (row) await syncRun(svc, c.core, row, { list }).catch((e) => console.error("云 Agent 对账失败:", e));
    else await svc.finishRun(id, d.messageId, "done", undefined, d.replyId);
  }
}

export const cloudAgentRoutes = (_ctx: PluginContext): Route[] => [
  // 旧盯回复接口: 保留形状, 新版本由云端回调推送, 不再有在盯的条目
  r(GET, PATH_CLOUD_AGENT_WATCHES, () => json({ watches: [] })),
  r(DELETE, PATH_CLOUD_AGENT_WATCH, (c) => {
    const id = pathParam(c.params, 0);
    if (!isCloudAgentRef(id)) throw bad("watchId 不合法");
    return json({ ok: true });
  }),
  // 后台提醒常开 (#187): 列表时把还没注册回调的接入补注册一次
  r(GET, PATH_CLOUD_AGENT_GATEWAYS, async (c) => {
    const svc = svcOf(c);
    await svc.ensureNotify(baseOf(c.url));
    return json({ gateways: await svc.list(c.url.searchParams.get("health") === "1") });
  }),
  // 登记清单 (#1737 P1): 客户端缓存 24 小时, 过期带 If-None-Match 验, 没变 304; 只在有接入没订上回调时补注册
  r(GET, PATH_CLOUD_AGENT_REGISTRY, async (c) => {
    const svc = svcOf(c);
    if (notifyPending(await svc.list())) await svc.ensureNotify(baseOf(c.url));
    const reg = await registryOf(svc);
    return etagged(c.req, reg.rev, () => reg);
  }),
  r(POST, PATH_CLOUD_AGENT_GATEWAYS, async (c) => {
    const svc = svcOf(c);
    const added = await svc.add(await body(c, parseCloudAgentGateway));
    await svc.ensureNotify(baseOf(c.url));
    return json({ ...added, notify: svc.notifyState(added.id) });
  }),
  // 桥接转发不在发送表 (#1360): 列表并上同窗口的 ctx_bridge 行
  r(GET, PATH_CLOUD_AGENT_RUNS, async (c) => json({ runs: await withBridged(c.core, svcOf(c), gw(c)) })),
  // 主人写直连 (#1737 P3) 的发送不经 CF: 页面隐藏 / 应用退后台时把还在跑的交来登记一次, 回调照旧提醒与落定; 已登记的跳过
  r(POST, PATH_CLOUD_AGENT_RUNS, async (c) => {
    const id = gw(c);
    const svc = svcOf(c);
    const notify = svc.notifyState(id).enabled;
    const { runs } = await body(c, parseCloudAgentRunsIn);
    const fresh: CloudRunIn[] = [];
    for (const r of runs) {
      if (await svc.sentOf(id, r.messageId)) continue;
      svc.recordSent(id, r, r.at);
      fresh.push(r);
    }
    if (notify && fresh.length) await runningCards(c, svc, id, fresh);
    return json({ ok: true, registered: fresh.length });
  }),
  r(GET, PATH_CLOUD_AGENT_ACCOUNTS, async (c) => json(await accountFaces(c.core, gw(c), await listAccounts(svcOf(c), gw(c))))),
  r(PATCH, PATH_CLOUD_AGENT_ACCOUNT, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    return json(await patchAccount(svcOf(c), id, accountId, await body(c, parseCloudAgentAgentPatch)));
  }),
  r(GET, PATH_CLOUD_AGENT_ACCOUNT_QUOTA, async (c) => {
    const id = gw(c);
    const svc = svcOf(c);
    const { q, fresh } = await cachedAccountQuota(svc, id, ref(c, 1, "accountId"));
    // 新读数才顺带判额度预警与同组切换 (#894), 不等它; 缓存命中没有新信息 (#1495)
    if (fresh) void quotaSeen(c.core, svc.uid, id, [q]).catch(() => undefined);
    return json(q);
  }),
  // Worker 代取 (#23241): 记着前缀时 Worker 等完网关带 fill 头 POST 交回, 在作用域里重放; 没记着照原路 GET 一拍
  r(GET, PATH_CLOUD_AGENT_ACCOUNT_QUOTAS, async (c) => {
    const res = await accountQuotas(c);
    // Worker 没记着前缀时一拍进来 (#23241 第四刀): 照原路答完, 回包头交下次的出网前缀, Worker 剥掉不给调用方
    if (c.req.headers.get(HEADER_GW_NEXT) === ON) {
      const next = await quotaNext(svcOf(c), gw(c), quotaIds(c));
      if (next.length) res.headers.set(HEADER_GW_NEXT, JSON.stringify(next));
    }
    return res;
  }),
  r(POST, PATH_CLOUD_AGENT_ACCOUNT_QUOTAS, async (c) => {
    if (c.req.headers.get(HEADER_GW_FILL) !== ON) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NOT_FOUND);
    const hits = quotaHits(await readJson(c.req));
    return withGwHits(hits, () => accountQuotas(c));
  }),
  r(GET, PATH_CLOUD_AGENT_ACCOUNT_PROXY, async (c) => {
    const id = gw(c);
    return json({ proxy: await accountProxy(svcOf(c), id, ref(c, 1, "accountId")) });
  }),
  r(POST, PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE, async (c) => {
    const id = gw(c);
    return json(await rotateProxy(svcOf(c), id, ref(c, 1, "accountId")));
  }),
  r(POST, PATH_CLOUD_AGENT_ACCOUNT_PROJECTS, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    const raw = ((await readJson(c.req)) ?? {}) as { title?: unknown };
    const title = typeof raw.title === "string" ? raw.title.trim().slice(0, TITLE_MAX) : "";
    return json(await createProject(svcOf(c), id, accountId, title || undefined));
  }),
  r(POST, PATH_CLOUD_AGENT_STOP, async (c) => {
    const id = gw(c);
    return json(await stopProject(svcOf(c), id, ref(c, 1, "accountId"), ref(c, 2, "projectId")));
  }),
  r(DELETE, PATH_CLOUD_AGENT_ACCOUNT_PROJECT, async (c) => {
    const id = gw(c);
    return json(await deleteProject(svcOf(c), id, ref(c, 1, "accountId"), ref(c, 2, "projectId")));
  }),
  r(POST, PATH_CLOUD_AGENT_ACCOUNT_WATCH, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    const raw = ((await readJson(c.req)) ?? {}) as { projectId?: unknown };
    const projectId = typeof raw.projectId === "string" && isCloudAgentRef(raw.projectId) ? raw.projectId : undefined;
    return json(await watchAccount(svcOf(c), id, accountId, projectId));
  }),
  r(PATCH, PATH_CLOUD_AGENT_GATEWAY, async (c) => {
    const id = gw(c);
    const svc = svcOf(c);
    svc.rename(id, (await body(c, parseCloudAgentRename)).name);
    await svc.ensureNotify(baseOf(c.url));
    return json(OK);
  }),
  r(POST, PATH_CLOUD_AGENT_NOTIFY, async (c) => {
    const id = gw(c);
    const input = await body(c, parseCloudAgentNotify);
    return json(await svcOf(c).setNotify(id, input.enabled, baseOf(c.url)));
  }),
  r(DELETE, PATH_CLOUD_AGENT_GATEWAY, (c) => json({ ok: svcOf(c).remove(gw(c)) })),
  r(GET, PATH_CLOUD_AGENT_HEALTH, async (c) => json(await svcOf(c).health(gw(c)))),
  r(GET, PATH_CLOUD_AGENT_DIRECT, async (c) => json(await svcOf(c).direct(gw(c)))),
  // 消息附件代理: 带这条接入的令牌取上游文件, 客户端带 AIOA 凭据来取
  r(GET, PATH_CLOUD_AGENT_MEDIA, async (c) => {
    const id = gw(c);
    const accountId = query(c, QUERY_CLOUD_AGENT_MEDIA_ACCOUNT);
    const ref = c.url.searchParams.get(QUERY_CLOUD_AGENT_MEDIA_REF);
    if (!accountId || !ref) throw bad("要给 accountId 与 ref (消息附件里的地址)");
    return proxyMedia(svcOf(c), id, accountId, ref);
  }),
  r(GET, PATH_CLOUD_AGENT_WORKSPACE, async (c) => json(await agentFaces(c.core, gw(c), await svcOf(c).workspace(gw(c))))),
  r(PATCH, PATH_CLOUD_AGENT_WORKSPACE, async (c) => {
    const id = gw(c);
    return json(await svcOf(c).updateWorkspace(id, await body(c, parseCloudAgentWorkspacePatch)));
  }),
  r(GET, PATH_CLOUD_AGENT_QUOTA, async (c) => {
    const svc = svcOf(c);
    const report = await svc.quota(gw(c));
    rememberQuota(svc.uid, gw(c), report.accounts);
    void quotaSeen(c.core, svc.uid, gw(c), report.accounts).catch(() => undefined);
    return json(report);
  }),
  r(GET, PATH_CLOUD_AGENT_AGENTS, async (c) => json({ agents: (await agentFaces(c.core, gw(c), await svcOf(c).workspace(gw(c)))).agents })),
  r(GET, PATH_CLOUD_AGENT_AGENT, async (c) => {
    const id = gw(c);
    return json(await svcOf(c).agent(id, ref(c, 1, "agentId")));
  }),
  r(PATCH, PATH_CLOUD_AGENT_AGENT, async (c) => {
    const id = gw(c);
    const agentId = ref(c, 1, "agentId");
    return json(await svcOf(c).patchAgent(id, agentId, await body(c, parseCloudAgentAgentPatch)));
  }),
  r(GET, PATH_CLOUD_AGENT_MESSAGES, async (c) => {
    const id = gw(c);
    return json({ messages: await svcOf(c).messages(id, ref(c, 1, "agentId"), scope(c), limitOf(c)) });
  }),
  r(POST, PATH_CLOUD_AGENT_MESSAGES, async (c) => {
    const id = gw(c);
    const agentId = ref(c, 1, "agentId");
    const input = await body(c, parseCloudAgentText);
    return json(await reminded(c, await svcOf(c).send(id, agentId, input.text, input.projectId), { gateway: id, agentId, text: input.text }));
  }),
  r(GET, PATH_CLOUD_AGENT_REPLY, async (c) => {
    const id = gw(c);
    const agentId = ref(c, 1, "agentId");
    const messageId = query(c, "messageId");
    if (!messageId) throw bad("要给 messageId (发送返回的那个)");
    return json(await svcOf(c).reply(id, agentId, messageId, scope(c)));
  }),
  r(GET, PATH_CLOUD_AGENT_GROUPS, async (c) => json({ groups: (await svcOf(c).workspace(gw(c))).groups })),
  r(POST, PATH_CLOUD_AGENT_GROUPS, async (c) => {
    const id = gw(c);
    const { name, parentId } = await body(c, parseCloudAgentGroup);
    if (!name) throw bad("新建分组要给 name");
    return json(await svcOf(c).addGroup(id, name, parentId ?? undefined));
  }),
  r(PATCH, PATH_CLOUD_AGENT_GROUP, async (c) => {
    const id = gw(c);
    const groupId = ref(c, 1, "groupId");
    const change = await body(c, parseCloudAgentGroup);
    // "未分组" 是这边合成的, 折叠只存客户端本地, 不写回云端
    if (groupId === CLOUD_AGENT_UNGROUPED && change.name === undefined) return json(OK);
    await svcOf(c).renameGroup(id, groupId, change);
    return json(OK);
  }),
  r(DELETE, PATH_CLOUD_AGENT_GROUP, async (c) => {
    await svcOf(c).removeGroup(gw(c), ref(c, 1, "groupId"));
    return json(OK);
  }),
  r(GET, PATH_CLOUD_AGENT_PROJECTS, async (c) => {
    const id = gw(c);
    return json({ projects: await svcOf(c).projects(id, ref(c, 1, "accountId")) });
  }),
  r(GET, PATH_CLOUD_AGENT_PROJECT_MESSAGES, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    const projectId = ref(c, 2, "projectId");
    // before: 上一页给的 nextBefore, 往前翻一页; 上游给了 hasMore / nextBefore 才回
    const before = c.url.searchParams.get(QUERY_CLOUD_AGENT_BEFORE) || undefined;
    if (before !== undefined && !isCloudAgentCursor(before)) throw bad("before 不合法");
    const svc = svcOf(c);
    const raw = c.url.searchParams.get(QUERY_CLOUD_AGENT_RAW) === "1";
    const page = await svc.projectMessages(id, accountId, projectId, limitOf(c), before, raw);
    // 回调没到的运行: 最新一页里已有完整回复就标成完成, 不然 "运行中" 一直挂到超时
    if (!before) await reconcile(c, id, page.messages, accountId, projectId);
    return json(page);
  }),
  r(POST, PATH_CLOUD_AGENT_PROJECT_MESSAGES, async (c) => {
    const id = gw(c);
    const accountId = ref(c, 1, "accountId");
    const projectId = ref(c, 2, "projectId");
    const input = await body(c, parseCloudAgentText);
    // 按会话发: 盯回复时用 accountId / projectId 取那个会话, agentId 不参与匹配
    const sent = { ...(await svcOf(c).sendToProject(id, accountId, projectId, input.text)), accountId };
    return json(await reminded(c, sent, { gateway: id, text: input.text }));
  }),
];
