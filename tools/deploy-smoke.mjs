#!/usr/bin/env node
// 部署后冒烟 (#2460): 健康检查不过, 或主 Hub 报数据版本闸门不是 ok, 退出码 1, deploy.yml 据此 wrangler rollback 回上一版
// 主 Hub 按 deferred 策略最多 300 秒后才换新代码, 期间旧实例答 404 不算失败; 401/403 (母号令牌不对) 只提示, 不回滚
// 用法: AUTH_TOKEN=... node tools/deploy-smoke.mjs [--base https://域名, 默认取 server/wrangler.toml 的第一条 route] [--tries 6] [--wait 5000] [--self-test]
import { readFileSync } from "node:fs";

const HEALTH = "/health";
const MARKS = "/api/v1/deploy/marks";

/** 服务地址: 参数, 否则取 wrangler.toml 第一条 route */
export function baseOf(arg, toml) {
  if (arg) return arg.replace(/\/+$/, "");
  const m = /\[\[routes\]\]\s*\npattern\s*=\s*"([^"/]+)/.exec(toml ?? "");
  return m ? `https://${m[1]}` : "";
}

/** 一次回应怎么判: ok 过, retry 再试, warn 跳过深查, fail 回滚 */
export function verdict(path, status, body) {
  if (path === HEALTH) return status === 200 && body?.ok === true ? "ok" : status >= 500 || status === 0 ? "retry" : "fail";
  if (status === 200) return body?.gate === "ok" ? "ok" : "fail";
  if (status === 404 || status === 401 || status === 403) return "warn";
  return "retry";
}

async function probe(base, path, token, tries, wait, fetchFn = fetch) {
  let last = "";
  for (let i = 0; i < tries; i++) {
    let status = 0;
    let body;
    try {
      const r = await fetchFn(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
      status = r.status;
      body = await r.json().catch(() => undefined);
    } catch (e) {
      last = String(e);
    }
    const v = verdict(path, status, body);
    last = `${path} -> ${status} ${JSON.stringify(body ?? last).slice(0, 200)}`;
    if (v !== "retry") return { v, last };
    await new Promise((r) => setTimeout(r, wait));
  }
  return { v: "fail", last };
}

export async function smoke({ base, token, tries = 6, wait = 5000, fetchFn = fetch }) {
  const h = await probe(base, HEALTH, "", tries, wait, fetchFn);
  if (h.v !== "ok") return { ok: false, why: `健康检查不过: ${h.last}` };
  if (!token) return { ok: true, why: "没配 AUTH_TOKEN, 只查了健康检查" };
  const m = await probe(base, MARKS, token, tries, wait, fetchFn);
  if (m.v === "fail") return { ok: false, why: `主 Hub 闸门不过: ${m.last}` };
  return { ok: true, why: m.v === "warn" ? `主 Hub 深查跳过 (旧实例还在或令牌不对): ${m.last}` : `主 Hub 闸门 ok: ${m.last}` };
}

async function selfTest() {
  const res = (status, body) => ({ status, json: async () => body });
  const seq = (list) => {
    let i = 0;
    return async () => list[Math.min(i++, list.length - 1)];
  };
  const run = (list, token = "t") => smoke({ base: "https://x", token, tries: 3, wait: 0, fetchFn: seq(list) });
  const cases = [
    ["健康 + 闸门 ok", [res(200, { ok: true }), res(200, { gate: "ok" })], true],
    ["健康先 502 后好", [res(502), res(200, { ok: true }), res(200, { gate: "ok" })], true],
    ["健康一直 500", [res(500), res(500), res(500)], false],
    ["闸门 newer 回滚", [res(200, { ok: true }), res(200, { gate: "newer" })], false],
    ["旧实例 404 不回滚", [res(200, { ok: true }), res(404)], true],
    ["令牌不对 403 不回滚", [res(200, { ok: true }), res(403)], true],
    ["Hub 一直 500 回滚", [res(200, { ok: true }), res(500), res(500), res(500)], false],
  ];
  let bad = 0;
  for (const [name, list, want] of cases) {
    const r = await run(list);
    if (r.ok !== want) (bad++, console.error(`自测失败: ${name}: ${r.why}`));
  }
  if ((await run([res(200, { ok: true })], "")).ok !== true) (bad++, console.error("自测失败: 没令牌只查健康"));
  if (baseOf("", '[[routes]]\npattern = "aioa.example.com/*"') !== "https://aioa.example.com") (bad++, console.error("自测失败: 取 route"));
  if (bad) process.exit(1);
  console.log(`deploy-smoke 自测: ${cases.length + 2} 条通过`);
}

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
if (args.includes("--self-test")) await selfTest();
else {
  let toml = "";
  try {
    toml = readFileSync(new URL("../server/wrangler.toml", import.meta.url), "utf8");
  } catch {
    // 没有就只能靠参数或环境变量
  }
  const base = baseOf(opt("--base"), toml);
  if (!base) (console.error("部署冒烟: 不知道服务地址, 给 --base"), process.exit(1));
  const r = await smoke({ base, token: process.env.AUTH_TOKEN, tries: Number(opt("--tries") ?? 6), wait: Number(opt("--wait") ?? 5000) });
  console.log(`部署冒烟 ${base}: ${r.ok ? "通过" : "失败"}, ${r.why}`);
  if (!r.ok) process.exit(1);
}
