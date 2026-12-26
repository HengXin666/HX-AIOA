// 云 Agent 单测的假远端, 从 cloud-agent.test.ts 挪出 (文件行数上限)
export const TOKEN = "cloud_token_123";
export type Call = { method: string; path: string; auth: string | null; body?: any };
export type Msg = { id: string; role: string; text: string; createdAt: number; jobStatus?: string };

/** 假远端: 只认 TOKEN; metadata 写入会改快照; 记下每次调用。 */
export function fakeCloud() {
  const calls: Call[] = [];
  const ws = {
    updatedAtMs: 10,
    groups: [{ id: "g1", name: "工作", collapsed: false }, { id: "g2", name: "生活", collapsed: true }] as any[],
    bots: [
      { id: "bot1", name: "助理", groupId: "g1", activeAccountId: "a1", activeSessionId: "p1", activityBusy: true, pinned: true, platformId: "vendor-x" },
      { id: "bot2", name: "写手", groupId: "g2", activeAccountId: "a2" },
    ] as any[],
    accounts: { a1: { id: "a1", displayName: "主账号", handle: "me@example.com", status: "online", platformId: "vendor-x" }, a2: { id: "a2", handle: "two@example.com" } },
  };
  const messages: Msg[] = [
    { id: "m1", role: "user", text: "上一个问题", createdAt: 1 },
    { id: "m2", role: "assistant", text: "上一个回答", createdAt: 2 },
  ];
  const hooks: { id: string; url: string; events: string[]; secret: string; createdAt?: number }[] = [];
  let hookSeq = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const auth = new Headers(init?.headers).get("Authorization");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const path = u.pathname.replace("/api/v1", "");
    calls.push({ method, path: path + u.search, auth, body });
    if (path === "/health") return Response.json({ ok: true, version: "1.0.0" });
    if (auth !== `Bearer ${TOKEN}`) return Response.json({ ok: false, error: { message: "令牌无效" } }, { status: 401 });
    const k = `${method} ${path}`;
    if (k === "GET /webhooks") return Response.json({ ok: true, webhooks: hooks.map(({ secret: _secret, ...h }) => h) });
    if (k === "POST /webhooks") {
      hookSeq += 1;
      const hook = { id: `wh_${hookSeq}`, url: String(body?.url ?? ""), events: Array.isArray(body?.events) ? body.events : [], secret: `hook_secret_${hookSeq}`, createdAt: 1 };
      hooks.push(hook);
      return Response.json({ ok: true, ...hook });
    }
    if (method === "PATCH" && path.startsWith("/webhooks/")) {
      const hook = hooks.find((h) => h.id === path.slice("/webhooks/".length));
      if (!hook) return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
      if (body?.rotateSecret === true) {
        hookSeq += 1;
        hook.secret = `hook_secret_${hookSeq}`;
      }
      return Response.json({ ok: true, id: hook.id, url: hook.url, events: hook.events, secret: hook.secret });
    }
    if (method === "DELETE" && path.startsWith("/webhooks/")) {
      const at = hooks.findIndex((h) => h.id === path.slice("/webhooks/".length));
      if (at >= 0) hooks.splice(at, 1);
      return Response.json({ ok: true });
    }
    if (k === "GET /workspace") return Response.json({ ok: true, workspace: ws });
    if (k === "POST /workspace/metadata") {
      ws.groups = body.groups;
      for (const b of body.bots) {
        const bot = ws.bots.find((x) => (ws.accounts as any)[x.activeAccountId]?.handle === b.matchHandle);
        if (bot) Object.assign(bot, { name: b.name, groupId: b.groupId, ...(b.pinned !== undefined ? { pinned: b.pinned } : {}) });
      }
      return Response.json({ ok: true });
    }
    if (k === "GET /accounts") return Response.json({ ok: true, accounts: [{ id: "a1", handle: "me@example.com", displayName: "主账号", status: "online", botId: "bot1" }, { id: "a3", handle: "new@example.com", status: "offline" }] });
    if (k === "GET /accounts/a1/quota") return Response.json({ ok: true, accountId: "a1", quota: { dailyUsed: 30, dailyLimit: 100 } });
    if (k === "GET /accounts/a1/proxy") return Response.json({ ok: true, proxy: { mode: "socks5", host: "10.0.0.1", port: 1080 } });
    if (k === "POST /accounts/a1/proxy/rotate") return Response.json({ ok: true, proxy: { mode: "http", host: "10.0.0.2", port: 8080 }, probed: 4, removed: 1 });
    if (k === "GET /accounts/a1/projects")
      return Response.json({ ok: true, projects: [{ id: "p2", kind: "project", title: "B", status: "Working", activityMs: 2000 }, { id: "p1", kind: "main", title: null, activityAt: "2026-11-28T00:00:00Z" }] });
    if (k === "DELETE /accounts/a1/projects/p2") return Response.json({ ok: true, deleted: true });
    if (k === "POST /accounts/a1/watch") return Response.json({ ok: true, watching: true, projectId: body?.projectId ?? "p2" });
    if (k === "POST /accounts/a1/projects") return Response.json({ ok: true, project: { id: "p7", title: body?.title ?? null, kind: "project" } });
    if (k === "GET /quota") return Response.json({ ok: true, quotas: [{ accountId: "a1", quota: { dailyUsed: 10, dailyLimit: 100 } }, { error: { message: "暂无额度" } }] });
    if (k === "GET /accounts/a1/projects/p1/messages" || k === "GET /bots/bot1/messages") return Response.json({ ok: true, messages });
    if (k === "POST /bots/bot1/messages") {
      messages.push({ id: "m3", role: "user", text: body.text, createdAt: 3 });
      return Response.json({ ok: true, accepted: true, accountId: "a1", projectId: "p1", messageId: "m3" });
    }
    if (k === "POST /accounts/a1/projects/p1/messages") {
      messages.push({ id: "m9", role: "user", text: body.text, createdAt: 9 });
      return Response.json({ ok: true, accepted: true, messageId: "m9" });
    }
    return Response.json({ ok: false, error: { message: "没有" } }, { status: 404 });
  };
  return { calls, ws, messages, hooks, fetch: fetch as typeof globalThis.fetch };
}
