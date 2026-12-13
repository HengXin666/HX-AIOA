import { AGENT_KINDS, CTX_TOKEN_PREFIX, KEY_PREFIX, PATH_AGENT_SETUP, kindTitle, manualDispatchLine, productName, sessionViaOf, type AgentKind } from "@hx-aioa/protocol";
import { baseOf, setupText } from "./api-chats";
import { GET } from "./constants";
import type { Core } from "./core";
import { scopeText } from "./ctx/access";
import { grantLogins, grantOpen } from "./ctx/grant-points";
import { promptOf } from "./ctx/grants-api";

const PAGE_RE = new RegExp(`^${PATH_AGENT_SETUP.replace("{secret}", "([^/]+)")}$`);
const HTML = "text/html; charset=utf-8";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// product: 主人在接入窗口里点的产品名 (#571), 兜底的 "其他" 为空串; line: 只在自己对话里派活的 (Hark) 换成那句标注
type Guide = { kind: AgentKind; product: string; text: string; line?: string };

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
    const text = promptOf({ base, name: g.name, token: secret, perms: g.perms, scope: scopeText(core, g.scope), kind: g.kind, ...(g.product ? { product: g.product } : {}), workspace }, core.prompts);
    const product = productName(g.kind, g.product);
    return { kind: g.kind, product, text, ...(workspace && sessionViaOf(g.product, g.target) === "manual" ? { line: manualDispatchLine(product) } : {}) };
  }
  if (!secret.startsWith(KEY_PREFIX)) return null;
  const info = await core.registry.keyBySecret(secret);
  const hit = info ? core.chats.byKey(info.id) : null;
  return hit ? { kind: "cloud-poll", product: productName("cloud-poll", hit.agent.product), text: setupText(core, base, hit.meta.channel, hit.agent, secret) } : null;
}

/** 一句话接入里的网页指引 (#534): Agent 与人打开的是同一页, 正文按凭据现算, 不缓存。 */
export async function agentSetupPage(core: Core, req: Request, url: URL): Promise<Response | null> {
  if (req.method !== GET) return null;
  const m = PAGE_RE.exec(url.pathname);
  if (!m) return null;
  const g = await setupGuide(core, baseOf(url), decodeURIComponent(m[1] ?? ""), req.headers.get("User-Agent"));
  const body = g
    ? `<h1>接入 HX-AIOA · ${esc([kindTitle(g.kind), g.product].filter(Boolean).join(" · "))}</h1><p>${esc(g.line ?? AGENT_KINDS[g.kind].line)}。照下面一步步做:</p><pre>${esc(g.text)}</pre>`
    : "<h1>接入链接无效</h1><p>链接已被吊销或过期。请主人在群里重新接入一次。</p>";
  const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>接入 HX-AIOA</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px}pre{white-space:pre-wrap;word-break:break-all;background:#f4f4f5;padding:12px;border-radius:8px}@media (prefers-color-scheme:dark){body{background:#111;color:#ddd}pre{background:#1d1d1f}}</style></head><body>${body}</body></html>`;
  return new Response(page, { status: g ? 200 : 404, headers: { "Content-Type": HTML, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
