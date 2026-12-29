import { PATH_MAIL_DESTS, isMailAddr, type MailDest, type MailDests } from "@hx-aioa/protocol";
import { GET, POST } from "../constants";
import { OWNER, type ReqCtx, route } from "../core";
import type { Env } from "../env";
import { badJson, fail, json, readJson } from "../http";
import type { PluginRoute } from "../plugins/sdk/types";
import { mailSvc } from "./api";
import { mailNet } from "./icon";
import type { MailService } from "./service";

// 转发目标邮箱 (#2284): CF 邮件路由账号下的目标地址, 只有已验证的才能被 Worker 的 forward() 转到; 列表缓存在 D1 设置的 dests 键
const KEY_DESTS = "dests";
const CF_API = "https://api.cloudflare.com/client/v4";
const PER_PAGE = 50;
// CF 每个账号最多 200 个目标地址
const MAX_PAGES = 4;
export const ERR_NO_MAIL_TOKEN = "没配 CF_MAIL_TOKEN, 在 CF 后台验证转发地址后填进来";
const ERR_NO_ACCOUNT = "没配 CF_ACCOUNT_ID, 部署时随 CF_MAIL_TOKEN 一起同步";

type CfAddr = { email?: string; verified?: string | null };
type CfReply = { success?: boolean; errors?: { code?: number; message?: string }[]; result?: CfAddr | CfAddr[] };
type Cred = { token: string; account: string };

const credOf = (env: Env): Cred | string => (!env.CF_MAIL_TOKEN ? ERR_NO_MAIL_TOKEN : !env.CF_ACCOUNT_ID ? ERR_NO_ACCOUNT : { token: env.CF_MAIL_TOKEN, account: env.CF_ACCOUNT_ID });
const cached = (svc: MailService): MailDest[] => svc.getConf<MailDest[]>(KEY_DESTS, []);
/** 缓存的目标地址 (读前先 init), 手动转邮箱时拦没验证的。 */
export const destsOf = cached;

async function cf(c: Cred, path: string, init?: RequestInit): Promise<CfReply> {
  const res = await mailNet.fetch(`${CF_API}/accounts/${c.account}/email/routing/addresses${path}`, { ...init, headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" } });
  const body = (await res.json().catch(() => ({}))) as CfReply;
  if (!res.ok || body.success === false) throw new Error(`CF ${res.status}: ${(body.errors ?? []).map((e) => `${e.code ?? ""} ${e.message ?? ""}`.trim()).join("; ") || "无返回"}`);
  return body;
}

async function listCf(c: Cred): Promise<MailDest[]> {
  const out: MailDest[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const got = (await cf(c, `?page=${page}&per_page=${PER_PAGE}`)).result;
    const rows = Array.isArray(got) ? got : [];
    for (const r of rows) if (r.email) out.push({ email: r.email.toLowerCase(), verified: !!r.verified });
    if (rows.length < PER_PAGE) break;
  }
  return out.sort((a, b) => a.email.localeCompare(b.email));
}

/** 查 CF 并刷新缓存 (有变化才写); 没令牌或 CF 出错时给缓存加原因。 */
async function refresh(svc: MailService, env: Env): Promise<MailDests> {
  await svc.init();
  const c = credOf(env);
  if (typeof c === "string") return { dests: cached(svc), error: c };
  try {
    const dests = await listCf(c);
    if (JSON.stringify(dests) !== JSON.stringify(cached(svc))) await svc.setConf(KEY_DESTS, dests);
    return { dests };
  } catch (e) {
    console.warn("查转发目标邮箱失败:", String(e));
    return { dests: cached(svc), error: `CF 接口出错: ${String(e)}` };
  }
}

async function add(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as { email?: unknown } | undefined;
  if (!body || typeof body !== "object") return badJson();
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isMailAddr(email)) return fail(400, "邮箱地址不合法");
  const cred = credOf(c.core.env);
  if (typeof cred === "string") return fail(400, cred);
  try {
    await cf(cred, "", { method: "POST", body: JSON.stringify({ email }) });
  } catch (e) {
    console.warn("添加转发目标邮箱失败:", String(e));
    return fail(502, `CF 接口出错: ${String(e)}`);
  }
  return json(await refresh(mailSvc(c), c.core.env));
}

export const MAIL_DEST_ROUTES: PluginRoute[] = [route(GET, PATH_MAIL_DESTS, OWNER, async (c) => json(await refresh(mailSvc(c), c.core.env))), route(POST, PATH_MAIL_DESTS, OWNER, add)];
