import { CLOUD_AGENT_CODE, CLOUD_AGENT_PLUGIN, cloudQuotaLeft, type CtxAgents, type CtxDispatchReq, type CtxGatewayAgent, type CtxGrant } from "@hx-aioa/protocol";
import { accountQuota } from "../cloud-agent/account-ops";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import type { CloudAgentService } from "../cloud-agent/service";
import { CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import { CTX_TEXT_MAX, ERR_CTX_PERM, ERR_CTX_TEXT } from "./constants";
import { type GrantPoints, dispatchPoint, sendSession } from "./grant-points";
import { bad } from "./read";
import type { CtxReq } from "./route";

// 调度网关 Agent (#861): 外接令牌经颁发人的网关给云 Agent 发活, 相当于给颁发人加一个队友; 权限由颁发人勾 dispatch 控制
const PERM = "dispatch";
const BUSY = "busy";
const ID_MAX = 128;
const ERR_NO_GATEWAY = "颁发人没有云 Agent 网关";
const ERR_NOT_MINE = "网关不属于颁发人";
const ERR_NO_MESSAGE = "网关没有回消息 id";
const ERR_NO_RUN = "颁发人的网关里没有这条派活";
const ERR_ID = "gateway 与 agentId 必填";
const FAILED = ["error", "interrupted"];
const forbidden = (t: string) => new ApiFail(403, CODE_FORBIDDEN, t);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const idOk = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= ID_MAX;

/** 颁发人的网关服务: 要 dispatch 权限, 颁发人开着云 Agent 插件。 */
function serviceOf(core: Core, g: CtxGrant): CloudAgentService {
  if (!g.perms.includes(PERM)) throw forbidden(ERR_CTX_PERM);
  if (!core.l2a.on(CLOUD_AGENT_PLUGIN, g.uid)) throw forbidden(ERR_NO_GATEWAY);
  return (core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub).of(g.uid);
}

async function mineOf(svc: CloudAgentService, gateway: string): Promise<void> {
  if (!(await svc.list()).some((x) => x.id === gateway)) throw forbidden(ERR_NOT_MINE);
}

type P<K extends keyof GrantPoints> = GrantPoints[K];

/** ctx.dispatch.agents 的 core: 颁发人每条网关的 Agent, 取不到工作区的网关记进 errors; quota 时每个账号查一次额度。 */
export const agentsCore =
  (core: Core) =>
  async ({ grant, quota }: P<"ctx.dispatch.agents">["in"]): Promise<CtxAgents> => {
    const svc = serviceOf(core, grant);
    const errors: NonNullable<CtxAgents["errors"]> = [];
    const lists = await Promise.all(
      (await svc.list()).map(async (gw) => {
        try {
          const ws = await svc.workspace(gw.id);
          return ws.agents.map((a): CtxGatewayAgent => ({ gateway: gw.id, gatewayName: gw.name, agentId: a.id, name: a.name, ...(a.accountId ? { accountId: a.accountId } : {}), busy: a.status === BUSY || !!a.activity, ...(a.activity ? { activity: a.activity } : {}) }));
        } catch (e) {
          errors.push({ gateway: gw.id, error: errText(e) });
          return [];
        }
      }),
    );
    const agents = lists.flat();
    if (quota)
      await Promise.all(
        agents.map(async (a) => {
          const left = a.accountId ? cloudQuotaLeft(await accountQuota(svc, a.gateway, a.accountId).catch(() => null)) : undefined;
          if (left !== undefined) a.quotaLeft = left;
        }),
      );
    return { agents, ...(errors.length ? { errors } : {}) };
  };

/** ctx.dispatch.send 的 core: 经 agent.session.send 发 (被拒自动换 IP, #861 a1); 给 projectId 或 fresh 时按 Agent 的账号发。 */
export const sendCore =
  (core: Core) =>
  async ({ grant, req }: P<"ctx.dispatch.send">["in"]) => {
    const svc = serviceOf(core, grant);
    await mineOf(svc, req.gateway);
    const accountId = req.projectId || req.fresh ? (await svc.agent(req.gateway, req.agentId)).accountId || undefined : undefined;
    const out = await sendSession(core, {
      uid: grant.uid,
      gateway: req.gateway,
      agentId: req.agentId,
      ...(accountId ? { accountId } : {}),
      ...(accountId && req.projectId ? { projectId: req.projectId } : {}),
      title: req.title || grant.name,
      text: req.text,
    });
    if (!out.messageId) throw new ApiFail(502, CLOUD_AGENT_CODE, ERR_NO_MESSAGE);
    return { messageId: out.messageId, gateway: req.gateway, agentId: req.agentId, ...(out.accountId ? { accountId: out.accountId } : {}), ...(out.projectId ? { projectId: out.projectId } : {}) };
  };

/** ctx.dispatch.reply 的 core: 在颁发人的网关里按 messageId 找发送记录, 再取那个会话里对它的回复。 */
export const replyCore =
  (core: Core) =>
  async ({ grant, messageId }: P<"ctx.dispatch.reply">["in"]) => {
    const svc = serviceOf(core, grant);
    for (const gw of await svc.list()) {
      const row = svc.sentOf(gw.id, messageId);
      if (!row) continue;
      const scope = row.account_id && row.project_id ? { accountId: row.account_id, projectId: row.project_id } : {};
      const r = await svc.reply(gw.id, row.agent_id, messageId, scope);
      const failed = FAILED.includes(row.status);
      return { messageId, pending: !failed && r.pending, ...(r.reply ? { text: r.reply.text } : {}), status: row.status, ...(row.error ? { error: row.error } : {}) };
    }
    throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RUN);
  };

function parse(raw: unknown): CtxDispatchReq {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (!idOk(b.gateway) || !idOk(b.agentId)) throw bad(ERR_ID);
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > CTX_TEXT_MAX) throw bad(ERR_CTX_TEXT);
  if (b.projectId !== undefined && !idOk(b.projectId)) throw bad("projectId 不对");
  const title = typeof b.title === "string" && b.title.trim() ? b.title.trim().slice(0, ID_MAX) : undefined;
  return { gateway: b.gateway.trim(), agentId: b.agentId.trim(), text: b.text, ...(idOk(b.projectId) ? { projectId: b.projectId.trim() } : {}), ...(b.fresh === true ? { fresh: true } : {}), ...(title ? { title } : {}) };
}

export const agents = async (c: CtxReq) => json(await dispatchPoint(c.core, "ctx.dispatch.agents", { grant: c.grant, quota: c.url.searchParams.get("quota") === "1" }, agentsCore(c.core)));

export async function dispatch(c: CtxReq): Promise<Response> {
  const req = parse(await readJson(c.req));
  return json(await dispatchPoint(c.core, "ctx.dispatch.send", { grant: c.grant, req }, sendCore(c.core)));
}

export const dispatchReply = async (c: CtxReq) => json(await dispatchPoint(c.core, "ctx.dispatch.reply", { grant: c.grant, messageId: decodeURIComponent(c.params[0] ?? "") }, replyCore(c.core)));
