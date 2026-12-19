import { PATH_WORKFLOW_REVIEW, PATH_WORKFLOW_RUNS, WF_RUNS_LIMIT, type WfRunsResp, WF_MAX_SKEW_MS, WF_SIG_HEADER, WF_SIG_PREFIX, WF_TS_HEADER, parseWfHandoff, wfSignText } from "@hx-aioa/protocol";
import { hmac, safeEqual } from "../auth";
import { CODE_CONFLICT, CODE_NOT_CONFIGURED, CODE_UNAUTHORIZED, GET, POST } from "../constants";
import type { Core } from "../core";
import { fail, json } from "../http";
import { ERR_WF_BODY, ERR_WF_JSON, ERR_WF_OFF, ERR_WF_SIG, WF_BODY_MAX } from "./constants";
import { startWorkflow } from "./points";

const TS_RE = /^\d{1,12}$/;

export const isWorkflowRuns = (req: Request, url: URL): boolean => req.method === GET && url.pathname === PATH_WORKFLOW_RUNS;

/** GET /api/v1/workflow/runs (#806): 只给主人; 一次 SQLite 读, 页面打开时取一次, 不轮询。 */
export function workflowRuns(core: Core): WfRunsResp {
  return { enabled: !!core.env.WORKFLOW_HOOK_SECRET, runs: core.workflow?.list(WF_RUNS_LIMIT) ?? [] };
}

export const isWorkflowHook = (req: Request, url: URL): boolean => req.method === POST && url.pathname === PATH_WORKFLOW_REVIEW;

/** 签名头 sha256=<hex>, 签的是 `${秒级时间戳}.${原始正文}`, 时间戳与现在差 5 分钟以内。 */
async function signed(secret: string, ts: string, sig: string, raw: string, now: number): Promise<boolean> {
  if (!TS_RE.test(ts) || Math.abs(now - Number(ts) * 1000) > WF_MAX_SKEW_MS) return false;
  const got = sig.startsWith(WF_SIG_PREFIX) ? sig.slice(WF_SIG_PREFIX.length).toLowerCase() : "";
  return !!got && safeEqual(got, await hmac(secret, wfSignText(ts, raw)));
}

/**
 * POST /api/v1/workflow/review (#769): Actions 组好的交接物, 不认 bearer, 按 WORKFLOW_HOOK_SECRET 验签;
 * 没配密钥 503, 签名错或过期 401, 正文不对 400, 之后交给切点 agent.workflow.start (重复的回 duplicate, 不再开会话)。
 */
export async function handleWorkflowHook(core: Core, req: Request, now = Date.now()): Promise<Response> {
  const secret = core.env.WORKFLOW_HOOK_SECRET;
  if (!secret) return fail(503, ERR_WF_OFF, CODE_NOT_CONFIGURED);
  const raw = await req.text();
  if (raw.length > WF_BODY_MAX) return fail(413, ERR_WF_BODY);
  if (!(await signed(secret, req.headers.get(WF_TS_HEADER) ?? "", req.headers.get(WF_SIG_HEADER) ?? "", raw, now))) return fail(401, ERR_WF_SIG, CODE_UNAUTHORIZED);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, ERR_WF_JSON);
  }
  const handoff = parseWfHandoff(body);
  if (typeof handoff === "string") return fail(400, handoff);
  const out = await startWorkflow(core, { handoff, now });
  if (out.error) return fail(409, out.error, CODE_CONFLICT);
  return json({ ok: true, ...(out.duplicate ? { duplicate: true } : {}), ...(out.run ? { run: out.run } : {}) });
}
