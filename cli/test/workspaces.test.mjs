// hxaioa workspaces (#749): 列外接令牌能用的工作区, --prompt 取那台 hxoad 的提示词
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";
import { PROVISION_TIMEOUT_MS, workspaces } from "../src/workspaces.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const c = (host, online) => ({ conn: host, host, ws: "w", name: "HX-AIOA", path: "/x", online });
const LIST = {
  order: ["本机", "VPS"],
  granted: true,
  workspaces: [
    { key: "github.com/a/hx-aioa", name: "HX-AIOA", profile: "hx-aioa", pick: c("VPS", true), candidates: [c("本机", false), c("VPS", true)], login: "HXOA_PROFILE=hx-aioa hxoa --base https://v --login hx_1" },
    { key: "local:c/w", name: "笔记", profile: "notes", pick: { ...c("本机", true), name: "笔记" }, candidates: [c("本机", true)], note: "随手记", prompt: "这个工作区用 `HXOA_PROFILE=notes`\n\nhxoa --base https://l --login hx_2" },
  ],
};

async function logged() {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/workspaces` ? { json: LIST } : undefined));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("workspaces: 每项挑中的机器, 备用机器在线与否, 登录命令; --json 原样", async () => {
  const { srv, dir } = await logged();
  try {
    const r = await run(dir, srv.base, ["workspaces"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^可用工作区 2 个 \(机器顺序: 本机 > VPS\)\n/);
    assert.match(r.stdout, /hx-aioa {2}HX-AIOA · VPS · \/x {2}备用: 本机 \(离线\)\n {2}HXOA_PROFILE=hx-aioa hxoa --base https:\/\/v --login hx_1\n/);
    assert.match(r.stdout, /notes {2}笔记 · 本机 · \/x {2}随手记\n/);
    assert.equal(srv.reqs.at(-1).headers.authorization, "Bearer hxc_t");
    const j = await run(dir, srv.base, ["ctx", "workspaces", "--json"]);
    assert.deepEqual(JSON.parse(j.stdout), LIST);
  } finally {
    await srv.close();
  }
});

test("workspaces --prompt: 只打印那一项的提示词, 并把名字带给服务端; 没有就报错", async () => {
  const { srv, dir } = await logged();
  try {
    const r = await run(dir, srv.base, ["workspaces", "--prompt", "notes"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, `${LIST.workspaces[1].prompt}\n`);
    assert.equal(srv.reqs.at(-1).query.prompt, "notes");
    const bad = await run(dir, srv.base, ["workspaces", "--prompt", "hx-aioa"]);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /没有连接提示词/);
  } finally {
    await srv.close();
  }
});

test("workspaces --json: 老服务端回的远端地址带凭据时去掉 userinfo", async () => {
  const leak = { ...LIST, workspaces: [{ ...LIST.workspaces[0], remote: "https://x:ghp_leak@github.com/a/hx-aioa.git" }] };
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : r.path === `${CTX}/workspaces` ? { json: leak } : undefined));
  const dir = home();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    const j = await run(dir, srv.base, ["workspaces", "--json"]);
    assert.equal(j.stdout.includes("ghp_leak"), false);
    assert.equal(JSON.parse(j.stdout).workspaces[0].remote, "https://github.com/a/hx-aioa.git");
  } finally {
    await srv.close();
  }
});

test("开通与核验: 等得久且不重发 (#1212 线上: 15 秒超时重发撞上前一次, 报 409 却留下半截)", async () => {
  const seen = [];
  const call = async (p, method, path, body, opts) => (seen.push({ method, body, opts }), { name: body.name, steps: [] });
  await workspaces(call, {}, {}, ["new", "e2e-prov-y"]);
  await workspaces(call, {}, {}, ["check", "e2e-prov-y"]);
  for (const s of seen) assert.deepEqual(s.opts, { timeoutMs: PROVISION_TIMEOUT_MS, retries: 0 });
  assert.ok(PROVISION_TIMEOUT_MS >= 120_000);
  assert.equal(seen[1].body.check, true);
});

// #2024 自检: 清单里带登录的逐个真连 (登录, 读一行代码, ls-remote), 过一个算能干活; 结果回报服务端
import { checkOne, selfcheckOf } from "../src/workspaces.mjs";
const W = (profile, extra = {}) => ({ key: profile, name: profile, profile, pick: { conn: "c", host: "vps", ws: "w", name: profile, path: "/p", online: true }, candidates: [], login: `HXOA_PROFILE=${profile} hxoa --base https://fs.example.com --login hx_${profile}`, ...extra });
const fakeRun = (fail = {}) => {
  const calls = [];
  const run = (bin, args, opt) => {
    calls.push([opt.env.HXOA_PROFILE, ...args].join(" "));
    const bad = Object.entries(fail).find(([k]) => `${opt.env.HXOA_PROFILE} ${args[0]}` === k);
    return bad ? { status: 1, stderr: bad[1] } : { status: 0, stdout: "" };
  };
  return { run, calls };
};

test("自检: 登录, 读代码, git ls-remote 三步都过才算这个工作区通; 过一个就能干活", () => {
  const { run, calls } = fakeRun({ "b cat": "denied: 越界" });
  assert.equal(checkOne(W("a"), run), undefined);
  assert.deepEqual(calls, ["a --base https://fs.example.com --login hx_a", "a cat AGENTS.md 1 1", "a exec -- git ls-remote --exit-code origin HEAD"]);
  assert.match(checkOne(W("b"), run), /^读代码没过: denied: 越界/);
  assert.deepEqual(selfcheckOf({ granted: true, workspaces: [W("a"), W("b")] }, run), { ok: true, ws: ["a"] });
});

test("自检没过的原因照实写: 没开工作区, 清单空, 都没给登录, 本机没装 hxoa", () => {
  assert.match(selfcheckOf({ granted: false, workspaces: [W("a")] }).why, /接入时没开工作区/);
  assert.match(selfcheckOf({ granted: true, workspaces: [] }).why, /清单里没有工作区/);
  assert.match(selfcheckOf({ granted: true, workspaces: [W("a", { login: undefined, note: "没直授给你" })] }).why, /都没给登录: a 没直授给你/);
  const missing = () => ({ error: { code: "ENOENT" } });
  assert.match(selfcheckOf({ granted: true, workspaces: [W("a")] }, missing).why, /本机没装 hxoa/);
});
