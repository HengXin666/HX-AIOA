import { AGENT_KINDS, CTX_TOKEN_PREFIX, KEY_PREFIX, PATH_AGENT_SETUP, kindTitle, type AgentKind } from "@hx-aioa/protocol";
import { baseOf, setupText } from "./api-chats";
import { GET } from "./constants";
import type { Core } from "./core";
import { scopeText } from "./ctx/access";
import { promptOf } from "./ctx/grants-api";

const PAGE_RE = new RegExp(`^${PATH_AGENT_SETUP.replace("{secret}", "([^/]+)")}$`);
const HTML = "text/html; charset=utf-8";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type Guide = { kind: AgentKind; text: string };

// 凭据就是地址里的那一段: 外接令牌给本地 Agent / 用户触发的云 Agent 的指引, 群密钥给定时巡群的云 Agent 的指引
export async function setupGuide(core: Core, base: string, secret: string, ua: string | null): Promise<Guide | null> {
  if (secret.startsWith(CTX_TOKEN_PREFIX)) {
    const g = await core.ctx.store.bySecret(secret, ua);
    if (!g) return null;
    const text = promptOf({ base, name: g.name, token: secret, perms: g.perms, scope: scopeText(core, g.scope), kind: g.kind, ...(g.product ? { product: g.product } : {}) }, core.prompts);
    return { kind: g.kind, text };
  }
  if (!secret.startsWith(KEY_PREFIX)) return null;
  const info = await core.registry.keyBySecret(secret);
  const hit = info ? core.chats.byKey(info.id) : null;
  return hit ? { kind: "cloud-poll", text: setupText(core, base, hit.meta.channel, hit.agent, secret) } : null;
}

/** 一句话接入里的网页指引 (#534): Agent 与人打开的是同一页, 正文按凭据现算, 不缓存。 */
export async function agentSetupPage(core: Core, req: Request, url: URL): Promise<Response | null> {
  if (req.method !== GET) return null;
  const m = PAGE_RE.exec(url.pathname);
  if (!m) return null;
  const g = await setupGuide(core, baseOf(url), decodeURIComponent(m[1] ?? ""), req.headers.get("User-Agent"));
  const body = g
    ? `<h1>把你配置为 HX-AIOA 的${esc(kindTitle(g.kind))}</h1><p>${esc(AGENT_KINDS[g.kind].line)}。逐条照下面做, 不要跳步:</p><pre>${esc(g.text)}</pre>`
    : "<h1>接入链接无效</h1><p>链接已被吊销或过期。请主人在群里重新接入一次。</p>";
  const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>接入 HX-AIOA</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px}pre{white-space:pre-wrap;word-break:break-all;background:#f4f4f5;padding:12px;border-radius:8px}@media (prefers-color-scheme:dark){body{background:#111;color:#ddd}pre{background:#1d1d1f}}</style></head><body>${body}</body></html>`;
  return new Response(page, { status: g ? 200 : 404, headers: { "Content-Type": HTML, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
