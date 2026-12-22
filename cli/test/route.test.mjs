// 失败换出口换账号 (#998 片4): 分类, 下一步, 命令行端到端 (经代理重跑, 换账号重跑, 用尽退出码与 --json)
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { createServer as httpServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { ApiError } from "../src/http.mjs";
import { EXIT_NETWORK, EXIT_QUOTA, kindOf, mask, nextRoute } from "../src/route.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const FAST = { HXAIOA_RETRIES: "0", NO_PROXY: "", no_proxy: "", HXAIOA_PROXY: "", HXAIOA_CTX_PROFILES: "", HTTPS_PROXY: "", HTTP_PROXY: "", https_proxy: "", http_proxy: "" };

async function deadBase() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  return `http://127.0.0.1:${port}`;
}

/** 最小 HTTP 代理: CONNECT 一律接到 to (模拟换出口后连得上), 记下请求的目标。 */
async function tunnel(to) {
  const targets = [];
  const srv = httpServer();
  srv.on("connect", (req, sock, head) => {
    targets.push(req.url);
    const up = connect(Number(new URL(to).port), "127.0.0.1", () => {
      sock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      up.write(head);
      up.pipe(sock);
      sock.pipe(up);
    });
    up.on("error", () => sock.destroy());
    sock.on("error", () => up.destroy());
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const close = () => new Promise((r) => (srv.closeAllConnections?.(), srv.close(r)));
  return { base: `http://127.0.0.1:${srv.address().port}`, targets, close };
}

function ctxHome(profiles) {
  const dir = home();
  writeFileSync(join(dir, "ctx.json"), JSON.stringify({ profiles }));
  return dir;
}

test("kindOf: 断网 / 5xx 是网络, 429 / 402 / 余额不足是额度, 409 与 4xx 是其他", () => {
  assert.equal(kindOf(new ApiError(0, "连不上服务端: fetch failed", { network: true })), "network");
  assert.equal(kindOf(new ApiError(502, "502 Bad Gateway")), "network");
  assert.equal(kindOf(new ApiError(503, "503 维护")), "network");
  assert.equal(kindOf(new ApiError(429, "429 太频繁")), "quota");
  assert.equal(kindOf(new ApiError(402, "402 要付费")), "quota");
  assert.equal(kindOf(new ApiError(403, "403 余额不足")), "quota");
  assert.equal(kindOf(new ApiError(409, "409 对方没额度")), "other");
  assert.equal(kindOf(new ApiError(404, "404 没有")), "other");
  assert.equal(kindOf(new ApiError(0, "还没登录")), "other");
  assert.equal(kindOf(new Error("x")), "other");
});

test("nextRoute: 出口按序换, 用尽给 set_proxy; 账号跳过当前与试过的, 非 ctx 只给提示", () => {
  const net = new ApiError(0, "断网", { network: true });
  const a = nextRoute(net, { proxy: "http://p1:8080,direct" }, "ctx", {});
  assert.deepEqual([a.action, a.to, a.env.HTTPS_PROXY, a.env.NODE_USE_ENV_PROXY, a.env.HXAIOA_ROUTE_PROXY], ["switch_ip", "http://p1:8080", "http://p1:8080", "1", "1"]);
  const b = nextRoute(net, {}, "ctx", { HXAIOA_PROXY: "http://p1:8080,direct", HXAIOA_ROUTE_PROXY: "1" });
  assert.deepEqual([b.action, b.to, b.env.HTTPS_PROXY], ["switch_ip", "direct", ""]);
  assert.equal(nextRoute(net, {}, "ctx", { HXAIOA_PROXY: "http://p1:8080,direct", HXAIOA_ROUTE_PROXY: "2" }).action, "set_proxy");
  assert.equal(nextRoute(net, {}, "send", {}).action, "set_proxy");

  const quota = new ApiError(429, "429 没额度");
  const c = nextRoute(quota, { profile: "a", profiles: "a,b,c" }, "ctx", {});
  assert.deepEqual([c.action, c.to, c.env.HXAIOA_CTX_PROFILE, c.env.HXAIOA_ROUTE_TRIED], ["switch_account", "b", "b", "a"]);
  const d = nextRoute(quota, {}, "ctx", { HXAIOA_CTX_PROFILES: "a,b,c", HXAIOA_CTX_PROFILE: "b", HXAIOA_ROUTE_TRIED: "a" });
  assert.equal(d.to, "c");
  assert.equal(nextRoute(quota, {}, "ctx", { HXAIOA_CTX_PROFILES: "a,b", HXAIOA_CTX_PROFILE: "b", HXAIOA_ROUTE_TRIED: "a" }).action, "add_account");
  assert.equal(nextRoute(quota, { profiles: "a,b" }, "send", {}).action, "add_account");
  assert.equal(nextRoute(new ApiError(404, "404"), { proxy: "http://p1" }, "ctx", {}).action, "none");
  assert.equal(mask("http://u:pw@p1:8080/"), "http://***:***@p1:8080");
});

test("ctx send 断网: 换 --proxy 出口重跑, 经代理发出, cid 不变", async () => {
  const dead = await deadBase();
  const srv = await fakeServer(({ path }) => (path === `${CTX}/send` ? { json: { seq: 77, ts: 1 } } : undefined));
  const proxy = await tunnel(srv.base);
  try {
    const dir = ctxHome({ default: { server: dead, token: "hxc_a" } });
    const r = await run(dir, dead, ["ctx", "send", "g1", "好的", "--proxy", proxy.base, "--json"], FAST);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /网络失败 .*换出口 http:\/\/127\.0\.0\.1:\d+ 重跑/);
    assert.deepEqual(proxy.targets, [new URL(dead).host]);
    const sent = srv.reqs.filter((q) => q.path === `${CTX}/send`);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].headers.authorization, "Bearer hxc_a");
    assert.equal(JSON.parse(r.stdout).cid, sent[0].body.cid);
  } finally {
    await proxy.close();
    await srv.close();
  }
});

test("ctx send 额度用完 (429): 换 --profiles 下一个账号重跑, 同一个 cid", async () => {
  const srv = await fakeServer(({ path, headers }) => {
    if (path !== `${CTX}/send`) return undefined;
    return headers.authorization === "Bearer hxc_a" ? { status: 429, json: { error: "额度用完" } } : { json: { seq: 88, ts: 1 } };
  });
  try {
    const dir = ctxHome({ a: { server: srv.base, token: "hxc_a" }, b: { server: srv.base, token: "hxc_b" } });
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "好的", "--profile", "a", "--profiles", "a,b"], FAST);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /额度失败 .*换账号 b 重跑/);
    assert.match(r.stdout, /已发送 #88/);
    const sent = srv.reqs.filter((q) => q.path === `${CTX}/send`);
    assert.deepEqual(sent.map((q) => q.headers.authorization), ["Bearer hxc_a", "Bearer hxc_b"]);
    assert.equal(sent[0].body.cid, sent[1].body.cid);
  } finally {
    await srv.close();
  }
});

test("用尽: 网络退出码 6 / 额度退出码 7, --json 给 kind 与 action; 其他错误仍是 1", async () => {
  const dead = await deadBase();
  const srv = await fakeServer(({ path, headers }) => {
    if (path !== `${CTX}/send`) return undefined;
    return headers.authorization === "Bearer hxc_x" ? { status: 404, json: { error: "群不存在" } } : { status: 429, json: { error: "额度用完" } };
  });
  try {
    const net = await run(ctxHome({ default: { server: dead, token: "hxc_a" } }), dead, ["ctx", "send", "g1", "好的", "--json"], FAST);
    assert.equal(net.code, EXIT_NETWORK, net.stderr);
    const n = JSON.parse(net.stdout.trim().split("\n").pop());
    assert.deepEqual([n.ok, n.kind, n.action], [false, "network", "set_proxy"]);
    assert.match(net.stderr, /失败分类: 网络; 下一步: 换出口重试/);

    const dir = ctxHome({ a: { server: srv.base, token: "hxc_a" }, b: { server: srv.base, token: "hxc_b" }, x: { server: srv.base, token: "hxc_x" } });
    const quota = await run(dir, srv.base, ["ctx", "send", "g1", "好的", "--profile", "a", "--profiles", "a,b", "--json"], FAST);
    assert.equal(quota.code, EXIT_QUOTA, quota.stderr);
    assert.match(quota.stderr, /换账号 b 重跑/);
    const q = JSON.parse(quota.stdout.trim().split("\n").pop());
    assert.deepEqual([q.kind, q.action], ["quota", "add_account"]);

    const other = await run(dir, srv.base, ["ctx", "send", "g1", "好的", "--profile", "x", "--profiles", "x,b"], FAST);
    assert.equal(other.code, 1);
    assert.equal(other.stderr, "404 群不存在\n");
  } finally {
    await srv.close();
  }
});
