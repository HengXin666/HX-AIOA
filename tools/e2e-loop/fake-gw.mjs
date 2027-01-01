// 端到端实测用的假云 Agent 网关 (#2544): BotArk 接口子集, 只认一个令牌; 收到用户消息后按剧本回一条并签名回调 message.completed 与 final
// 用法: node tools/e2e-loop/fake-gw.mjs <端口> <令牌>; 也被 tools/e2e-loop.mjs 直接 import
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PREFIX = "/api/v1";
const ACC = "acc1";
const BOT = "bot1";
const MAIN = "p1";
const REPLY_MS = 600;
const DEFAULT_REPLY = "收到, 这件已做完: 根因是回源 hash 不一致, 已修并附 PR。";

/** 起假网关; 返回地址, 调用记录与改剧本的口子。 */
export function fakeGateway(token, log = () => {}) {
  const calls = [];
  const hooks = [];
  const replies = [];
  const account = { id: ACC, handle: "e2e@fake.gw", displayName: "E2E 云账号", status: "online", platformId: "hark", botId: BOT };
  const projects = new Map([[MAIN, { id: MAIN, kind: "main", title: null, status: "idle" }]]);
  const messages = new Map([[MAIN, []]]);
  let seq = 0;
  const ws = () => ({
    updatedAtMs: 1,
    groups: [{ id: "g1", name: "E2E", collapsed: false }],
    bots: [{ id: BOT, name: "云助手", groupId: "g1", activeAccountId: ACC, activeSessionId: MAIN, activityBusy: [...projects.values()].some((p) => p.status === "working"), platformId: "hark" }],
    accounts: { [ACC]: account },
  });

  async function deliver(event, body) {
    for (const h of hooks.filter((x) => x.events.includes(event))) {
      const raw = JSON.stringify({ id: `evt_${randomUUID()}`, type: event, createdAt: Date.now(), ...body });
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = createHmac("sha256", h.secret).update(`${ts}.${raw}`).digest("hex");
      const headers = { "Content-Type": "application/json", "X-Webhook-Id": h.id, "X-Webhook-Event": event, "X-Webhook-Delivery": randomUUID(), "X-Webhook-Timestamp": ts, "X-Webhook-Signature": `sha256=${sig}` };
      const r = await fetch(h.url, { method: "POST", headers, body: raw }).catch((e) => ({ status: 0, text: async () => String(e) }));
      log(`回调 ${event} ${h.url} -> ${r.status}`);
    }
  }

  // 一回合: run.started, 写一条助手回复, message.completed, 再投 final 结束标记
  async function turn(pid, userMsg) {
    const p = projects.get(pid);
    p.status = "working";
    const base = { botId: BOT, accountId: ACC, projectId: pid, replyTo: userMsg.id };
    await new Promise((r) => setTimeout(r, REPLY_MS));
    await deliver("run.started", base);
    await new Promise((r) => setTimeout(r, REPLY_MS));
    const text = replies.shift() ?? DEFAULT_REPLY;
    const reply = { id: `m${++seq}`, role: "assistant", text, createdAt: Date.now(), jobStatus: "completed" };
    messages.get(pid).push(reply);
    await deliver("message.completed", { ...base, messageId: reply.id, status: "done", error: null, preview: text.slice(0, 200), toolCalls: 0, final: false });
    p.status = "idle";
    await new Promise((r) => setTimeout(r, REPLY_MS));
    await deliver("message.completed", { ...base, messageId: reply.id, status: "done", error: null, preview: "", toolCalls: 0, final: true });
  }

  function say(pid, text) {
    if (!messages.has(pid)) messages.set(pid, []), projects.set(pid, { id: pid, kind: "project", title: null, status: "idle" });
    const m = { id: `m${++seq}`, role: "user", text, createdAt: Date.now() };
    messages.get(pid).push(m);
    void turn(pid, m);
    return { ok: true, accepted: true, accountId: ACC, projectId: pid, messageId: m.id };
  }

  function route(method, path, body) {
    if (path === "/health") return { ok: true, version: "1.13.99-e2e" };
    const k = `${method} ${path}`;
    if (k === "GET /workspace") return { ok: true, workspace: ws() };
    if (k === "POST /workspace/metadata") return { ok: true };
    if (k === "GET /accounts") return { ok: true, accounts: [account] };
    if (k === "GET /quota") return { ok: true, quotas: [{ accountId: ACC, quota: { dailyUsed: 3, dailyLimit: 100 } }] };
    if (k === "GET /webhooks") return { ok: true, webhooks: hooks.map(({ secret: _s, ...h }) => h) };
    if (k === "POST /webhooks") {
      const h = { id: `wh_${hooks.length + 1}`, url: String(body?.url ?? ""), events: Array.isArray(body?.events) ? body.events : [], secret: body?.secret || `hook_${randomUUID()}`, createdAt: Date.now() };
      hooks.push(h);
      return { ok: true, ...h };
    }
    const hook = /^\/webhooks\/([^/]+)$/.exec(path);
    if (hook) {
      const h = hooks.find((x) => x.id === hook[1]);
      if (method === "DELETE") return hooks.splice(hooks.indexOf(h), h ? 1 : 0), { ok: true };
      if (h && body?.url) h.url = body.url;
      if (h && Array.isArray(body?.events)) h.events = body.events;
      if (h && body?.rotateSecret) h.secret = `hook_${randomUUID()}`;
      return h ? { ok: true, ...h } : null;
    }
    const acc = /^\/accounts\/([^/]+)(\/.*)?$/.exec(path);
    if (acc && acc[1] === ACC) {
      const rest = acc[2] ?? "";
      if (rest === "/quota") return { ok: true, accountId: ACC, quota: { dailyUsed: 3, dailyLimit: 100 } };
      if (rest === "/projects" && method === "GET") return { ok: true, projects: [...projects.values()] };
      if (rest === "/projects" && method === "POST") {
        const id = `p${projects.size + 1}`;
        projects.set(id, { id, kind: "project", title: body?.title ?? null, status: "idle" });
        messages.set(id, []);
        return { ok: true, project: projects.get(id) };
      }
      if (rest === "/watch") return { ok: true, watching: true, projectId: body?.projectId ?? MAIN };
      const msg = /^\/projects\/([^/]+)\/messages$/.exec(rest);
      if (msg && method === "GET") return { ok: true, messages: messages.get(msg[1]) ?? [] };
      if (msg && method === "POST") return say(msg[1], String(body?.text ?? ""));
    }
    if (k === `GET /bots/${BOT}/messages`) return { ok: true, messages: messages.get(MAIN) };
    if (k === `POST /bots/${BOT}/messages`) return say(body?.projectId ?? MAIN, String(body?.text ?? ""));
    if (k === `GET /bots/${BOT}`) return { ok: true, bot: ws().bots[0] };
    return null;
  }

  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const u = new URL(req.url ?? "/", "http://x");
      const path = u.pathname.startsWith(PREFIX) ? u.pathname.slice(PREFIX.length) : u.pathname;
      let body;
      try {
        body = raw ? JSON.parse(raw) : undefined;
      } catch {
        body = undefined;
      }
      const method = req.method ?? "GET";
      calls.push({ method, path, body });
      const send = (status, data) => (res.writeHead(status, { "Content-Type": "application/json" }), res.end(JSON.stringify(data)));
      if (path !== "/health" && req.headers.authorization !== `Bearer ${token}`) return send(401, { ok: false, error: { message: "令牌无效" } });
      const out = route(method, path, body);
      log(`${method} ${path} -> ${out ? 200 : 404}`);
      if (!out) return send(404, { ok: false, error: { message: `假网关没有 ${method} ${path}` } });
      send(200, out);
    });
  });
  return {
    calls,
    messages,
    hooks,
    /** 下一回合回这句。 */
    script: (text) => replies.push(text),
    listen: (port = 0) => new Promise((r) => server.listen(port, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((r) => server.close(r)),
    ids: { account: ACC, bot: BOT, project: MAIN },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const gw = fakeGateway(process.argv[3] ?? "fake-gw-token", (s) => console.log(s));
  console.log(`假网关 ${await gw.listen(Number(process.argv[2] ?? 0))}`);
}
