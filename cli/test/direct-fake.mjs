// 测试用: 假 BotArk 网关 (REST v1 + /api/v1/events SSE) 与工作区样本
import { EventEmitter } from "node:events";
import { createServer } from "node:http";

// 一眼看出是假的密钥; 断言输出里不出现它
export const KEY = "test-not-a-real-key";

const g = (id, name, parentId, extra = {}) => ({ id, name, ...(parentId ? { parentId } : {}), ...extra });
const bot = (id, name, accountId, groupId, extra = {}) => ({ id, name, activeAccountId: accountId, groupId, ...extra });
const acc = (id, handle, status = "online", extra = {}) => ({ handle, displayName: handle, status, ...extra });
const BIG = ["a10", "a11", "a12", "a13", "a14"];

/** 四种本地锁定各一个: 分组名「本地锁定」, 分组 localLocked, 账号 localLocked, handle 在 localLocks (大小写不同)。 */
export const WORKSPACE = {
  workspace: {
    groups: [g("g_root_aioa", "AIOA使用中"), g("g_root_local", "本地使用中"), g("g_team", "队A", "g_root_aioa"), g("g_leaf", "本地锁定", "g_root_local"), g("g_flag", "锁旗", "g_root_aioa", { localLocked: true }), g("g_big", "大组", "g_root_aioa")],
    bots: [
      bot("b1", "甲", "a1", "g_team", { activityBusy: true, activityText: "修 bug" }),
      bot("b2", "乙", "a2", "g_team"),
      bot("b3", "丙", "a3", "g_leaf"),
      bot("b4", "丁", "a4", "g_flag"),
      bot("b5", "戊", "a5", "g_team"),
      bot("b6", "己", "a6", "g_team"),
      bot("b7", "庚", "a7", "g_team"),
      ...BIG.map((a, i) => bot(`b1${i}`, `大${i}`, a, "g_big")),
    ],
    accounts: {
      a1: acc("a1", "jia"),
      a2: acc("a2", "yi"),
      a3: acc("a3", "bing"),
      a4: acc("a4", "ding"),
      a5: acc("a5", "wu", "online", { localLocked: true }),
      a6: acc("a6", "ji"),
      a7: acc("a7", "geng", "offline"),
      ...Object.fromEntries(BIG.map((a) => [a, acc(a, `big-${a}`)])),
    },
    localLocks: ["JI"],
  },
};

export const quotaBody = (id) => ({ accountId: id, quota: { meters: { harkTokens: { dailyUsed: 2500, dailyLimit: 10000, poolUsed: 40000, poolLimit: 100000 } } } });

/**
 * 假网关: reqs 记每个请求 (含 Authorization); /api/v1/events 先回头再挂着, push(obj) 给所有连着的流推一条 data,
 * 每次有流连上 emit("stream", res); 发消息 emit("message", body)。routes 可覆盖 "METHOD 路径" 的回应。
 */
export async function fakeBotArk(routes = {}) {
  const reqs = [];
  const streams = [];
  const bus = new EventEmitter();
  const srv = createServer(async (req, res) => {
    const parts = [];
    for await (const c of req) parts.push(c);
    const raw = Buffer.concat(parts).toString("utf8");
    const path = new URL(req.url, "http://x").pathname;
    const rec = { method: req.method, path, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined };
    reqs.push(rec);
    if (path === "/api/v1/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": ok\n\n");
      streams.push(res);
      res.on("close", () => streams.splice(streams.indexOf(res), 1));
      return bus.emit("stream", res);
    }
    const custom = routes[`${req.method} ${path}`];
    const r = custom ? await custom(rec) : defaults(rec, bus);
    res.writeHead(r?.status ?? (r ? 200 : 404), { "Content-Type": "application/json" });
    res.end(JSON.stringify(r?.json ?? { error: { code: "not_found", message: "没有" } }));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const push = (obj) => {
    for (const s of streams) s.write(`data: ${JSON.stringify(obj)}\n\n`);
  };
  const close = () =>
    new Promise((r) => {
      for (const s of streams) s.destroy();
      srv.close(r);
      srv.closeAllConnections?.();
    });
  return { base: `http://127.0.0.1:${srv.address().port}`, reqs, push, bus, streams, close };
}

function defaults(rec, bus) {
  if (rec.method === "GET" && rec.path === "/api/v1/workspace") return { json: WORKSPACE };
  const m = rec.path.match(/^\/api\/v1\/accounts\/([^/]+)\/(quota|projects)(?:\/([^/]+)\/messages)?$/);
  if (!m) return undefined;
  if (m[2] === "quota") return { json: quotaBody(m[1]) };
  if (!m[3]) return { json: { project: { id: "p-new", title: "" } } };
  bus.emit("message", rec);
  return { json: { accepted: true, messageId: "m-user-1" } };
}
