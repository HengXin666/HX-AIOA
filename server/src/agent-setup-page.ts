import { CTX_MENTION_DEFAULT, CTX_TOKEN_PREFIX, KEY_PREFIX, MAPPING_TOKEN_EXPIRES, PATH_AGENT_SETUP, kindTitle, productName, sessionViaOf, type AgentKind, type CtxGrant, type CtxMentionMode } from "@hx-aioa/protocol";
import { baseOf, setupText } from "./api-chats";
import { GET } from "./constants";
import type { Core } from "./core";
import { scopeText } from "./ctx/access";
import { grantLogins, grantOpen, setupPage } from "./ctx/grant-points";
import { promptOf } from "./ctx/grants-api";

const PAGE_RE = new RegExp(`^${PATH_AGENT_SETUP.replace("{secret}", "([^/]+)")}$`);
// 写给 Agent 读: 谁的 @ 会送到它 (#657)
const MENTION_WHO: Record<CtxMentionMode, string> = { self: "只有我", all: "群里任何人", list: "我指定的成员" };
const ON = "1";

// product: 主人在接入窗口里点的产品名 (#571), 兜底的 "其他" 为空串
type Guide = { kind: AgentKind; product: string; text: string };

const expiresText = (at: number): string => (at >= MAPPING_TOKEN_EXPIRES ? "" : `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`);

// 按令牌算的说明变量 (#657): 有效期, 谁能 @, 主人交代事情走网关还是手动对话, 回复会不会被转进群
function grantVars(g: CtxGrant, workspace: boolean): Record<string, string> {
  const via = workspace ? sessionViaOf(g.product, g.target) : undefined;
  const gateway = via === "gateway" && !!g.target;
  return {
    expires: expiresText(g.expires),
    mention: MENTION_WHO[(g.mention ?? CTX_MENTION_DEFAULT).mode],
    gateway: gateway ? ON : "",
    manual: via === "manual" ? ON : "",
    archive: gateway && g.archive !== false ? ON : "",
  };
}

// 凭据就是地址里的那一段: 外接令牌给本地 Agent / 用户触发的云 Agent 的指引, 群密钥给定时巡群的云 Agent 的指引
export async function setupGuide(core: Core, base: string, secret: string, ua: string | null): Promise<Guide | null> {
  if (secret.startsWith(CTX_TOKEN_PREFIX)) {
    const g = await core.ctx.store.bySecret(secret, ua);
    if (!g) return null;
    // 接入进度第 4 步的依据 (#653): 第一次读取记进授权, 走切点 agent.grant.open
    await grantOpen(core, { grant: g, client: ua, now: Date.now() });
    // 产品由主人在接入窗口里选 (#571), 不让 Agent 自己挑; 没存产品的旧令牌走通用写法; 经映射接入的再加工作区登录段 (#612), 密钥按这把外接令牌现解
    const { logins } = await grantLogins(core, g, secret);
    const workspace = logins.join("\n");
    const text = promptOf({ base, name: g.name, token: secret, perms: g.perms, scope: scopeText(core, g.scope), kind: g.kind, ...(g.product ? { product: g.product } : {}), workspace, vars: grantVars(g, !!workspace) }, core.prompts);
    return { kind: g.kind, product: productName(g.kind, g.product), text };
  }
  if (!secret.startsWith(KEY_PREFIX)) return null;
  const info = await core.registry.keyBySecret(secret);
  const hit = info ? core.chats.byKey(info.id) : null;
  return hit ? { kind: "cloud-poll", product: productName("cloud-poll", hit.agent.product), text: setupText(core, base, hit.meta.channel, hit.agent, secret) } : null;
}

/** 一句话接入里的网页指引 (#534): 正文按凭据现算, 不缓存; 默认出 Markdown, 响应形状经切点 agent.setup.page (#657)。 */
export async function agentSetupPage(core: Core, req: Request, url: URL): Promise<Response | null> {
  if (req.method !== GET) return null;
  const m = PAGE_RE.exec(url.pathname);
  if (!m) return null;
  const g = await setupGuide(core, baseOf(url), decodeURIComponent(m[1] ?? ""), req.headers.get("User-Agent"));
  const accept = req.headers.get("Accept");
  const out = await setupPage(core, g ? { title: ["接入 HX-AIOA", kindTitle(g.kind), g.product].filter(Boolean).join(" · "), text: g.text, accept } : { accept });
  return new Response(out.body, { status: out.status, headers: { "Content-Type": out.type, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
