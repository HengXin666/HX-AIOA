import { CTX_PROVISION_STEPS, CTX_WS_PROMPT_Q, parseCtxProvision, type CtxProvisionStep, type CtxProvisionStepId, type CtxProvisioned } from "@hx-aioa/protocol";
import { bearerOf } from "../auth";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { ERR_PROVISION_PERM, errCtxPermMissing } from "./constants";
import { agentWorkspaces, provisionWorkspace } from "./grant-points";
import type { CtxReq } from "./route";

/** GET /ctx/workspaces (#749): 要 read; 列表与选机都在切点 agent.workspaces, 外接令牌明文交给切面解出或封存各台的连接令牌。 */
export async function workspaces(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("read")) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing("read"));
  const prompt = c.url.searchParams.get(CTX_WS_PROMPT_Q)?.trim();
  return json(await agentWorkspaces(c.core, { grant: c.grant, token: bearerOf(c.req), ...(prompt ? { prompt } : {}) }));
}

// 没有切面给的项: 工作区与登录是没启用 hxoa, GitHub 只在给了仓库时要, 项目映射只在点名项目时要
const MISSING: Record<CtxProvisionStepId, string> = {
  workspace: "接入人没启用 hxoa 插件, 开不了工作区",
  grant: "工作区没开成, 没有直授",
  mapping: "工作区没开成, 没并进项目映射",
  github: "接入人没启用 GitHub 授权插件, 仓库没放行",
  login: "工作区没开成, 没有登录",
};

/** 补齐五项并按固定顺序排: 不需要的项记成跳过, 该有却没有的记成未配。 */
export function provisionSteps(out: CtxProvisioned, need: { repo: boolean; project: boolean; drop?: boolean }): CtxProvisionStep[] {
  return CTX_PROVISION_STEPS.map((id) => {
    const got = out.steps.find((s) => s.id === id);
    if (got) return got;
    // 清理 (#1327) 时没切面回的项就是没有要清的
    if (need.drop) return { id, ok: true, skipped: true, note: "没有要清的" };
    if ((id === "github" && !need.repo) || (id === "mapping" && !need.project)) return { id, ok: true, skipped: true, note: id === "github" ? "没给仓库, 不用放行" : "没点名项目, 不并映射" };
    return { id, ok: false, note: MISSING[id] };
  });
}

/** POST /ctx/workspaces (#1212): 要 provision; 开通与核验都在切点 agent.workspace.provision, 这里只校验入参与补齐结果。 */
export async function provision(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes("provision")) throw new ApiFail(403, CODE_FORBIDDEN, ERR_PROVISION_PERM);
  const req = parseCtxProvision(await readJson(c.req));
  if (typeof req === "string") throw new ApiFail(400, CODE_BAD_REQUEST, req);
  const out = await provisionWorkspace(c.core, { grant: c.grant, token: bearerOf(c.req), req, base: c.url.origin });
  return json({ ...out, steps: provisionSteps(out, { repo: !!req.repo, project: !!req.project, ...(req.drop ? { drop: true } : {}) }) } satisfies CtxProvisioned);
}
