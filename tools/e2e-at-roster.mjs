#!/usr/bin/env node
// @ 名单线上实测的造数 (#1295): 外接令牌建一次性测试群, 造测试成员 (最后一个叫 "Zz 排最后"), 颁一把叫 NeKo-PM 的群密钥 (Agent 段), 给测试员一对令牌登已部署 Web
// 环境变量: AIOA_SERVER, AIOA_CTX_TOKEN (外接令牌 hxc_, 要 send 权限); 可选 E2E_COUNT (默认 60), E2E_TTL (秒, 默认 1200)
// 用法: node tools/e2e-at-roster.mjs up  打印 {channel, refresh, ...}, 把 refresh 写进浏览器 localStorage aioa.refresh 后打开 /#/chat/<channel>
//       node tools/e2e-at-roster.mjs down <channel>  删群 (测试账号, 密钥, 消息一起清), 打印剩余 (都应是 0)
const server = process.env.AIOA_SERVER?.replace(/\/$/, "");
const token = process.env.AIOA_CTX_TOKEN;
if (!server || !token) {
  console.error("需要环境变量 AIOA_SERVER 和 AIOA_CTX_TOKEN (外接令牌)");
  process.exit(2);
}
const ROOMS = "/api/v1/ctx/e2e-rooms";
const COUNT = Number(process.env.E2E_COUNT ?? 60);
const TTL = Number(process.env.E2E_TTL ?? 1200);

async function call(method, path, body) {
  const res = await fetch(server + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${text}`);
  return JSON.parse(text);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "up") {
  const room = await call("POST", ROOMS, { ttl: TTL });
  const at = `${ROOMS}/${encodeURIComponent(room.channel)}`;
  const names = Array.from({ length: COUNT }, (_, i) => (i === COUNT - 1 ? "Zz 排最后" : `测试成员 ${String(i + 1).padStart(2, "0")}`));
  const added = await call("POST", `${at}/members`, { count: COUNT, names });
  const key = await call("POST", `${at}/keys`, { name: "NeKo-PM" });
  const s = await call("POST", `${at}/session`);
  console.log(JSON.stringify({ channel: room.channel, title: room.title, expires: room.expires, members: added.total, agent: key.name, viewer: s.user.display, refresh: s.refresh }));
} else if (cmd === "down" && arg) {
  console.log(JSON.stringify(await call("DELETE", `${ROOMS}/${encodeURIComponent(arg)}`)));
} else {
  console.error("用法: e2e-at-roster.mjs up | down <channel>");
  process.exit(2);
}
