// 作用域文件 (#2263): 同步落盘 (全量, 增量, 沿用, 删除), skills 链到 .claude/skills 且不动别人的目录, 写回, 收活自动同步的前置行
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, run } from "./helpers.mjs";

const { chatSpaceRoute, ctxSpaceRoute, filesStampOf, normPath, spaceLine, spacePrefix, syncSpace } = await import("../src/ctx-space.mjs");

const f = (path, rev = 1, level = "room") => ({ level, scope: `${level}:x`, path, kind: "memory", rev, sha: `${path}.${rev}`, size: 3, by: { id: "u", name: "u" }, at: 1, shadowed: [], editable: true });
const shaOf = (files) => files.map((x) => `${x.path}@${x.rev}`).join("|");

/** 假服务端: files 当前树, 记下每次请求; 正文是 "<路径> v<版本>"。 */
function fake(files) {
  const calls = [];
  const state = { files };
  const call = async (_cfg, method, path, body) => {
    calls.push([method, path, body]);
    const u = new URL(path, "http://x");
    const sha = shaOf(state.files);
    if (u.pathname.endsWith("/raw")) {
      const hit = state.files.find((x) => x.path === u.searchParams.get("path") && x.level === u.searchParams.get("level"));
      return { text: async () => `${hit.path} v${hit.rev}` };
    }
    if (u.searchParams.get("have") === sha) return { room: "g1", sha, same: true, layers: [] };
    return { room: "g1", sha, files: state.files, layers: [] };
  };
  return { call, calls, state, raws: () => calls.filter(([, p]) => p.includes("/raw")).length };
}

const cwd = () => mkdtempSync(join(tmpdir(), "hxaioa-space-"));

test("路径校验与触发包戳", () => {
  assert.equal(normPath("memory/a.md"), "memory/a.md");
  assert.equal(normPath("/wiki/交接/x.md"), "wiki/交接/x.md");
  for (const bad of ["../x", "memory/../../etc", "skills/a", "context/x.md", "other/a.md", "memory//a"]) assert.equal(normPath(bad), null, bad);
  assert.deepEqual(filesStampOf("cursor=9\nfiles=0a1b2c3d 本群有作用域文件"), { sha: "0a1b2c3d" });
  assert.deepEqual(filesStampOf({ files: { sha: "ab" } }), { sha: "ab" });
  assert.equal(filesStampOf("cursor=9\nshared=v1.0a1b2c3d"), null);
});

test("全量 → 沿用 (同戳不发请求, 带 have 只回 same) → 增量只拉变了的 → 删除与清空目录", async () => {
  const dir = cwd();
  const s = fake([f("memory/m.md"), f("wiki/交接/w.md"), f("skills/a/SKILL.md", 1, "project")]);
  const route = ctxSpaceRoute(s.call, {}, "g1");
  const a = await syncSpace(route, "g1", { cwd: dir });
  const rdir = join(dir, ".hx-aioa/files/g1");
  assert.equal(a.mode, "full");
  assert.equal(readFileSync(join(rdir, "wiki/交接/w.md"), "utf8"), "wiki/交接/w.md v1");
  assert.ok(lstatSync(join(dir, ".claude/skills/a")).isSymbolicLink());
  assert.equal(readFileSync(join(dir, ".claude/skills/a/SKILL.md"), "utf8"), "skills/a/SKILL.md v1");
  assert.match(spaceLine(a, dir), /^作用域文件: 已同步 3 个变更到 \.hx-aioa\/files\/g1 \(共 3 个\); 新\/改 .*skills 已链到 \.claude\/skills \(a\)/);

  const n = s.calls.length;
  const same = await syncSpace(route, "g1", { cwd: dir, stamp: { sha: a.sha } });
  assert.equal(s.calls.length, n, "同戳不发请求");
  assert.match(spaceLine(same, dir), /^作用域文件: 沿用, 3 个在 \.hx-aioa\/files\/g1$/);
  const again = await syncSpace(route, "g1", { cwd: dir });
  assert.equal(again.mode, "same");
  assert.ok(s.calls.at(-1)[1].includes(`have=${encodeURIComponent(a.sha)}`));
  assert.equal(s.raws(), 3);

  s.state.files = [f("memory/m.md", 2), f("wiki/交接/w.md"), f("skills/a/SKILL.md", 1, "project")];
  const d = await syncSpace(route, "g1", { cwd: dir, stamp: { sha: "different" } });
  assert.equal(d.mode, "delta");
  assert.deepEqual(d.changed, ["memory/m.md"]);
  assert.equal(s.raws(), 4, "只拉变了的那个");
  assert.equal(readFileSync(join(rdir, "memory/m.md"), "utf8"), "memory/m.md v2");

  s.state.files = [f("memory/m.md", 2)];
  const del = await syncSpace(route, "g1", { cwd: dir });
  assert.deepEqual(del.removed.sort(), ["skills/a/SKILL.md", "wiki/交接/w.md"]);
  assert.ok(!existsSync(join(rdir, "wiki")), "空目录一并删掉");
  assert.ok(!existsSync(join(dir, ".claude/skills/a")), "自己管的链接跟着删");
  assert.deepEqual(del.links.removed, ["a"]);
});

test(".claude/skills 下别人的同名目录不动; 带标记的拷贝算自己管的; 服务端给的坏路径不落盘", async () => {
  const dir = cwd();
  mkdirSync(join(dir, ".claude/skills/mine"), { recursive: true });
  writeFileSync(join(dir, ".claude/skills/mine/SKILL.md"), "用户自己的");
  mkdirSync(join(dir, ".claude/skills/old"), { recursive: true });
  writeFileSync(join(dir, ".claude/skills/old/.hx-aioa-managed"), "x\n");
  const s = fake([f("skills/mine/SKILL.md"), f("skills/old/SKILL.md"), f("../escape.md")]);
  const r = await syncSpace(ctxSpaceRoute(s.call, {}, "g1"), "g1", { cwd: dir });
  assert.equal(readFileSync(join(dir, ".claude/skills/mine/SKILL.md"), "utf8"), "用户自己的");
  assert.deepEqual(r.links.skipped, ["mine"]);
  assert.ok(lstatSync(join(dir, ".claude/skills/old")).isSymbolicLink(), "带标记的换成链接");
  assert.match(spaceLine(r, dir), /\.claude\/skills 下已有别人的 mine, 没动/);
  assert.ok(!existsSync(join(dir, ".hx-aioa/files/escape.md")) && !existsSync(join(dir, ".hx-aioa/escape.md")));
  assert.equal(r.count, 2);
});

test("群路由 (next): 服务端不认 have 时按指纹本地判沿用; 404 当没有, 其它错给一行", async () => {
  const dir = cwd();
  const s = fake([f("memory/m.md")]);
  const route = chatSpaceRoute(s.call, {}, "群 A");
  assert.match(await spacePrefix(route, "群 A", null, { cwd: dir }), /已同步 1 个变更到 \.hx-aioa\/files\/群 A/);
  assert.match(s.calls[0][1], /^\/api\/v1\/chats\/%E7%BE%A4%20A\/space$/);
  assert.match(await spacePrefix(route, "群 A", null, { cwd: dir }), /沿用/);
  const gone = async () => {
    throw Object.assign(new Error("没有"), { status: 404 });
  };
  assert.equal(await spacePrefix(chatSpaceRoute(gone, {}, "z"), "z", null, { cwd: dir }), "");
  assert.equal(await spacePrefix(chatSpaceRoute(gone, {}, "y"), "y", { sha: "" }, { cwd: dir }), "", "空戳且没同步过不发请求");
  assert.equal(await spacePrefix(chatSpaceRoute(fake([]).call, {}, "e"), "e", null, { cwd: dir }), "", "本群没有文件不出声");
  const boom = async () => {
    throw Object.assign(new Error("502 坏了"), { status: 502 });
  };
  assert.match(await spacePrefix(chatSpaceRoute(boom, {}, "z"), "z", null, { cwd: dir }), /作用域文件没同步上 \(502 坏了\), 动手前手动跑 hxaioa ctx space z/);
});

// 命令行: 写回 / 删 / 列树, ctx listen 与 next 收活时前置一行
const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", id: "g1" }, perms: ["read", "listen", "send"], triggers: ["mention"], expires: 1_800_000_000_000, head: 4500 };
const TREE = { room: "g1", sha: "0000abcd", files: [{ ...f("memory/m.md"), shadowed: ["project"] }], layers: [{ level: "room", scope: "room:g1", count: 1 }] };
const spaceApi = (r, prefix) => {
  if (r.path === `${prefix}/space/raw`) return { text: "记一笔\n" };
  if (r.path === `${prefix}/space` && r.method === "GET") return { json: TREE };
};

test("ctx space put / rm / ls: 正文走 stdin, 带层与理由; 没有 --reason 不发", async () => {
  const srv = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path === `${CTX}/space` && r.method === "PUT") return { json: { changed: true, entry: { ...f("memory/m.md", 3) }, sha: "1111aaaa" } };
    if (r.path === `${CTX}/space` && r.method === "DELETE") return { json: { changed: true, entry: null, sha: "2222bbbb" } };
    return spaceApi(r, CTX);
  });
  const dir = home();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    const p = await run(dir, srv.base, ["ctx", "space", "put", "g1", "memory/m.md", "--reason", "交接"], {}, "新内容\n");
    assert.equal(p.code, 0, p.stderr);
    assert.match(p.stdout, /已写 g1 群层 memory\/m.md 第 3 版, 树 1111aaaa/);
    const put = srv.reqs.find((q) => q.method === "PUT");
    assert.deepEqual(put.body, { room: "g1", level: "room", path: "memory/m.md", text: "新内容\n", reason: "交接" });
    const rm = await run(dir, srv.base, ["ctx", "space", "rm", "g1", "wiki/旧.md", "--reason", "过时"]);
    assert.match(rm.stdout, /已删 g1 群层 wiki\/旧.md/);
    assert.deepEqual(srv.reqs.find((q) => q.method === "DELETE").query, { room: "g1", level: "room", path: "wiki/旧.md", reason: "过时" });
    const ls = await run(dir, srv.base, ["ctx", "space", "ls", "g1"]);
    assert.match(ls.stdout, /g1 作用域文件 \(0000abcd\): 群 1\nmemory\/m.md {2}群 v1 {2}3B {2}盖住 项目 {2}可改/);
    const bad = await run(dir, srv.base, ["ctx", "space", "put", "g1", "memory/m.md"], {}, "x");
    assert.notEqual(bad.code, 0);
    assert.equal(srv.reqs.filter((q) => q.method === "PUT").length, 1);
  } finally {
    await srv.close();
  }
});

test("ctx listen: 首部 files= 与本地不同时先同步, 前置一行; --no-space 不同步", async () => {
  const text = "cursor=4512\nfiles=0000abcd 本群有作用域文件\n## 触发\n#4512 01:02 恒心: @Codex 看看";
  const pk = { trigger: { seq: 4512, ts: 1, room: "g1", from: "u:1", name: "恒心", kind: "text", text: "@Codex 看看" }, chain: [], context: [], cursor: 4512, files: { sha: "0000abcd" } };
  const srv = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path === `${CTX}/listen`) return { text, headers: { "X-Ctx-Cursor": "4512", "X-Ctx-Room": "g1" } };
    return spaceApi(r, CTX);
  }, { ws: true });
  srv.srv.on("ws", () => setTimeout(() => srv.push({ t: "ctx_trigger", packet: pk }), 20));
  const dir = home();
  const wd = cwd();
  try {
    assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
    const a = await run(dir, srv.base, ["ctx", "listen", "--no-space", "--timeout", "10"], {}, undefined, wd);
    assert.equal(a.code, 0, a.stderr);
    assert.equal(a.stdout, `${text}\n`);
    assert.equal(srv.reqs.filter((q) => q.path === `${CTX}/space`).length, 0);
    writeFileSync(join(dir, "ctx-state.json"), JSON.stringify({ profiles: { default: { cursor: 4511 } } }));
    const b = await run(dir, srv.base, ["ctx", "listen", "--timeout", "10"], {}, undefined, wd);
    assert.equal(b.code, 0, b.stderr);
    assert.equal(b.stdout, `作用域文件: 已同步 1 个变更到 .hx-aioa/files/g1 (共 1 个); 新/改 memory/m.md\n\n${text}\n`);
    assert.equal(readFileSync(join(wd, ".hx-aioa/files/g1/memory/m.md"), "utf8"), "记一笔\n");
  } finally {
    await srv.close();
  }
});

test("next: 有消息时先同步作用域文件, 一行在待处理之前; 简报戳与本地一样只打沿用", async () => {
  const pending = [{ seq: 101, ts: 1_700_000_000_101, channel: "g1", kind: "event", source: { id: "user:1", name: "主人", type: "user" }, data: { title: "看下记忆" } }];
  const srv = await fakeServer((r) => {
    if (r.path === "/api/v1/chat-agent/next") return { json: { pending, head: 101, cursor: 90, briefVersion: "b1", files: { sha: "0000abcd" } } };
    return spaceApi(r, "/api/v1/chats/g1");
  });
  const dir = home({ me: { name: "イデア", channel: "g1", sourceId: "agent:1" } });
  const wd = cwd();
  try {
    const a = await run(dir, srv.base, ["next"], {}, undefined, wd);
    assert.equal(a.code, 0, a.stderr);
    assert.match(a.stdout, /作用域文件: 已同步 1 个变更到 \.hx-aioa\/files\/g1 \(共 1 个\); 新\/改 memory\/m.md\n== 待处理 1 条/);
    const n = srv.reqs.filter((q) => q.path.startsWith("/api/v1/chats/g1/space")).length;
    const b = await run(dir, srv.base, ["next"], {}, undefined, wd);
    assert.match(b.stdout, /作用域文件: 沿用, 1 个在 \.hx-aioa\/files\/g1\n== 待处理/);
    assert.equal(srv.reqs.filter((q) => q.path.startsWith("/api/v1/chats/g1/space")).length, n, "戳一样不发请求");
  } finally {
    await srv.close();
  }
});
