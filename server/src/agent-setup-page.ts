import { CTX_GRANT_FRAME, CTX_TOKEN_PREFIX, type CtxGrantFrame, KEY_PREFIX, PATH_AGENT_SETUP, kindTitle, productName, type AgentKind } from "@hx-aioa/protocol";
import { baseOf, saveAgents, setupText } from "./api-chats";
import { GET } from "./constants";
import type { Core } from "./core";
import { scopeText } from "./ctx/access";
import { adapterFor, grantLogins, grantOpen, setupPage } from "./ctx/grant-points";
import { grantVars, promptOf } from "./ctx/grants-api";
import { agentBook } from "./prompts/book";
import { compilePath } from "./route-table";

const PAGE_RE = compilePath(PATH_AGENT_SETUP);

// product: 主人在接入窗口里点的产品名 (#571), 兜底的 "其他" 为空串
type Guide = { kind: AgentKind; product: string; text: string };

// 凭据就是地址里的那一段: 外接令牌给本地 Agent / 用户触发的云 Agent 的指引, 群密钥给定时巡群的云 Agent 的指引
export async function setupGuide(core: Core, base: string, secret: string, ua: string | null): Promise<Guide | null> {
  if (secret.startsWith(CTX_TOKEN_PREFIX)) {
    const g = await core.ctx.store.bySecret(secret, ua);
    if (!g) return null;
    // 接入进度第 4 步的依据 (#653): 第一次读取记进授权, 走切点 agent.grant.open; 第一次时推给颁发人, 接入窗口不再轮询 (#1169)
    const first = !g.opened;
    await grantOpen(core, { grant: g, client: ua, now: Date.now() });
    if (first) core.sockets.toUser(g.uid, core.users.ownerId(), { t: CTX_GRANT_FRAME, id: g.id } satisfies CtxGrantFrame);
    // 产品由主人在接入窗口里选 (#571), 不让 Agent 自己挑; 没存产品的旧令牌走通用写法; 经映射接入的再加工作区登录段 (#612), 密钥按这把外接令牌现解
    const { logins } = await grantLogins(core, g, secret);
    const workspace = logins.join("\n");
    const text = promptOf({ base, name: g.name, token: secret, perms: g.perms, scope: scopeText(core, g.scope), kind: g.kind, ...(g.product ? { product: g.product } : {}), ...(g.task ? { task: g.task } : {}), workspace, vars: grantVars(g, !!workspace, await adapterFor(core, g.product)) }, agentBook(core.prompts, g));
    return { kind: g.kind, product: productName(g.kind, g.product), text };
  }
  if (!secret.startsWith(KEY_PREFIX)) return null;
  const info = await core.registry.keyBySecret(secret);
  const hit = info ? core.chats.byKey(info.id) : null;
  // 接入进度第 4 步的依据 (#693): 群密钥的接入链接第一次被读取, 记在群资料的这个 Agent 上 (只写一次)
  if (hit && !hit.agent.opened) saveAgents(core, hit.meta.channel, (hit.meta.agents ?? []).map((a) => (a.keyId === hit.agent.keyId ? { ...a, opened: Date.now() } : a)));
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
