import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fakeServer, home, run } from "./helpers.mjs";

const CFG = { me: { name: "イデア", channel: "g1", sourceId: "agent:1" } };
const ITEMS = "/api/v1/pdata/hengxin666.todo/items/";

test("send --covers: 请求体带 covers 数组, reply 照常", async () => {
  const srv = await fakeServer(() => ({ json: { seq: 900 } }));
  try {
    const r = await run(home(CFG), srv.base, ["send", "已记: 买牛奶", "--reply", "850", "--covers", "849,850,#848"]);
    assert.equal(r.code, 0, r.stderr);
    const q = srv.reqs[0];
    assert.equal(q.path, "/api/v1/messages");
    assert.deepEqual(q.body, { text: "已记: 买牛奶", reply: 850, covers: [849, 850, 848] });
  } finally {
    await srv.close();
  }
});

test("done 与 me --trigger 的请求体", async () => {
  const srv = await fakeServer(({ path }) => {
    if (path === "/api/v1/chat-agent/done") return { json: { cursor: 851, left: 1 } };
    if (path === "/api/v1/chat-agent/trigger") return { json: { trigger: { expr: "every 2h", every: 7200, at: 1, tz: "Asia/Shanghai" } } };
  });
  const dir = home(CFG);
  try {
    const d = await run(dir, srv.base, ["done", "849", "851,852"]);
    assert.equal(d.code, 0, d.stderr);
    assert.deepEqual(srv.reqs[0].body, { seqs: [849, 851, 852] });
    assert.match(d.stdout, /游标 #851, 还剩 1 条/);
    const t = await run(dir, srv.base, ["me", "--trigger", "every 2h"], { TZ: "Asia/Shanghai" });
    assert.deepEqual(srv.reqs[1].body, { expr: "every 2h", tz: "Asia/Shanghai" });
    assert.match(t.stdout, /约每 7200 秒\) 时区 Asia\/Shanghai/);
    assert.equal((await run(dir, srv.base, ["done", "abc"])).code, 1);
  } finally {
    await srv.close();
  }
});

test("todo add: id 用 t-<src>, 占用了加 -2; todo set 冲突时打印当前行并退出 3", async () => {
  const rows = { "g1:t-849": { id: "g1:t-849", ver: 2, rev: 5, updated: 1, body: { channel: "g1", title: "旧的", state: "doing", prio: 1, created: 1 } } };
  const srv = await fakeServer(({ method, path, body }) => {
    if (!path.startsWith(ITEMS)) return undefined;
    const id = decodeURIComponent(path.slice(ITEMS.length));
    const cur = rows[id];
    if (method === "GET") return cur ? { json: { item: cur } } : { status: 404, json: { error: "没有这一行" } };
    if ((cur?.ver ?? 0) !== body.ver || id === "g1:t-x") return { status: 409, json: { error: "版本不对", code: "conflict", current: cur ?? { ...rows["g1:t-849"], id } } };
    rows[id] = { id, ver: body.ver + 1, rev: 6, updated: 2, body: body.body };
    return { json: { item: rows[id] } };
  });
  const dir = home(CFG);
  try {
    const a = await run(dir, srv.base, ["todo", "add", "买牛奶", "--src", "849", "--prio", "3", "--repo", "HengXin666/HX-AIOA", "--issue", "114"]);
    assert.equal(a.code, 0, a.stderr);
    assert.match(a.stdout, /已建: \[待进行\] P3 t-849-2 买牛奶 \(HengXin666\/HX-AIOA#114\)/);
    const b = rows["g1:t-849-2"].body;
    assert.equal(b.channel, "g1");
    assert.equal(b.src, 849);
    assert.equal(typeof b.created, "number");

    const s = await run(dir, srv.base, ["todo", "set", "t-849-2", "--state", "hold", "--repo", ""]);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(rows["g1:t-849-2"].body.state, "hold");
    assert.equal(rows["g1:t-849-2"].body.repo, undefined);
    assert.equal(srv.reqs.at(-1).body.ver, 1);

    const d = await run(dir, srv.base, ["todo", "done", "t-849", "--note", "放弃"]);
    assert.equal(d.code, 0);
    assert.equal(rows["g1:t-849"].body.state, "done");
    assert.equal(rows["g1:t-849"].body.note, "放弃");

    rows["g1:t-x"] = { ...rows["g1:t-849"], id: "g1:t-x" };
    const c = await run(dir, srv.base, ["todo", "set", "t-x", "--prio", "2"]);
    assert.equal(c.code, 3);
    assert.match(c.stdout, /^冲突, 当前是 \(ver 3\): \[已完成\] P1 t-x /m);
  } finally {
    await srv.close();
  }
});

test("todo add/set: 分区, 截止 (东八区), 提醒, 周期, 星标; 空串清掉", async () => {
  const rows = {};
  const srv = await fakeServer(({ method, path, body }) => {
    if (!path.startsWith(ITEMS)) return undefined;
    const id = decodeURIComponent(path.slice(ITEMS.length));
    if (method === "GET") return rows[id] ? { json: { item: rows[id] } } : { status: 404, json: { error: "没有这一行" } };
    rows[id] = { id, ver: body.ver + 1, rev: 1, updated: 1, body: body.body };
    return { json: { item: rows[id] } };
  });
  const dir = home(CFG);
  try {
    const a = await run(dir, srv.base, ["todo", "add", "交电费", "--id", "t-1", "--area", "生活", "--due", "2026-11-30 18:00", "--remind", "1440", "--every", "month", "--star"]);
    assert.equal(a.code, 0, a.stderr);
    const b = rows["g1:t-1"].body;
    assert.equal(b.due, Date.UTC(2026, 10, 30, 10, 0));
    assert.deepEqual(b.every, { unit: "month", n: 1, tz: 480 });
    assert.equal(b.remind, 1440);
    assert.equal(b.star, true);
    assert.match(a.stdout, /交电费 ★ \{生活\} 截止 11-30 18:00 提前1440分提醒 每个月/);
    const s = await run(dir, srv.base, ["todo", "set", "t-1", "--every", "none", "--remind", "", "--due", "2026-12-01"]);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(rows["g1:t-1"].body.every, undefined);
    assert.equal(rows["g1:t-1"].body.remind, undefined);
    assert.equal(rows["g1:t-1"].body.due, Date.UTC(2026, 11, 1, 15, 59));
    const bad = await run(dir, srv.base, ["todo", "set", "t-1", "--every", "hour"]);
    assert.notEqual(bad.code, 0);
  } finally {
    await srv.close();
  }
});

test("todo add/set --after: 逗号分隔去重, 空串清掉; 同 repo#issue 被拒时提示改用 todo set (#1100)", async () => {
  const rows = {};
  const srv = await fakeServer(({ method, path, body }) => {
    if (!path.startsWith(ITEMS)) return undefined;
    const id = decodeURIComponent(path.slice(ITEMS.length));
    if (method === "GET") return rows[id] ? { json: { item: rows[id] } } : { status: 404, json: { error: "没有这一行" } };
    if (body.body.issue === 1100) return { status: 400, json: { error: "本群已有 o/r#1100 的待办 t-5, 一件事只留一条, 改那一条" } };
    rows[id] = { id, ver: body.ver + 1, rev: 1, updated: 1, body: body.body };
    return { json: { item: rows[id] } };
  });
  const dir = home(CFG);
  try {
    const a = await run(dir, srv.base, ["todo", "add", "写文档", "--id", "t-2", "--after", "t-1, b.x.w1,t-1"]);
    assert.equal(a.code, 0, a.stderr);
    assert.deepEqual(rows["g1:t-2"].body.after, ["t-1", "b.x.w1"]);
    assert.match(a.stdout, /写文档 \[等 t-1,b\.x\.w1\]/);
    const s = await run(dir, srv.base, ["todo", "set", "t-2", "--after", ""]);
    assert.equal(s.code, 0, s.stderr);
    assert.equal(rows["g1:t-2"].body.after, undefined);
    const dup = await run(dir, srv.base, ["todo", "add", "又一条", "--id", "t-3", "--repo", "o/r", "--issue", "1100"]);
    assert.notEqual(dup.code, 0);
    assert.match(dup.stderr, /待办 t-5, 一件事只留一条.*hxaioa todo set t-5/);
  } finally {
    await srv.close();
  }
});

test("未知命令退出 1 并提示 hxaioa update; 不带参数与 help 退出 0", async () => {
  const dir = home();
  const u = await run(dir, "http://127.0.0.1:9", ["nosuch"]);
  assert.equal(u.code, 1);
  assert.match(u.stderr, /未知命令: nosuch.*hxaioa update/);
  const c = await run(dir, "http://127.0.0.1:9", ["ctx", "nosuch"]);
  assert.equal(c.code, 1);
  assert.match(c.stderr, /hxaioa update/);
  for (const args of [[], ["help"], ["--help"]]) {
    const h = await run(dir, "http://127.0.0.1:9", args);
    assert.equal(h.code, 0, args.join(" "));
    assert.match(h.stdout, /HX-AIOA Agent 命令行/);
  }
});

test("命令行常量与协议真源一致", () => {
  const ts = readFileSync(fileURLToPath(new URL("../../protocol/src/v1/agent-skill.ts", import.meta.url)), "utf8");
  for (const s of ['"X-Aioa-Skill"', '"X-Aioa-Want"', '"hx-aioa"', '"https://raw.githubusercontent.com"', "chat-agent/next", "chat-agent/done", "chat-agent/trigger"]) assert.ok(ts.includes(s), s);
});

test("命令行换版本: 只装 cli-v<版本> 且 sha256 与版本都对得上, 只升不降 (#166)", async () => {
  const { selfInstall } = await import("../src/update.mjs");
  const body = 'var VERSION = "0.7.0";\n';
  const files = {
    "/HengXin666/HX-AIOA/releases/download/cli-v0.7.0/hxaioa.mjs": body,
    "/HengXin666/HX-AIOA/releases/download/cli-v0.7.0/SHA256SUMS": `${createHash("sha256").update(body).digest("hex")}  hxaioa.mjs\n`,
    "/HengXin666/HX-AIOA/releases/download/cli-v0.8.0/hxaioa.mjs": 'var VERSION = "0.8.0";\n',
    "/HengXin666/HX-AIOA/releases/download/cli-v0.8.0/SHA256SUMS": `${"0".repeat(64)}  hxaioa.mjs\n`,
  };
  const srv = await fakeServer(({ path }) => (path in files ? { text: files[path] } : undefined));
  process.env.HXAIOA_GITHUB_BASE = srv.base;
  const file = join(mkdtempSync(join(tmpdir(), "self-")), "hxaioa");
  writeFileSync(file, 'var VERSION = "0.6.0";\n', { mode: 0o755 });
  try {
    assert.equal(await selfInstall("0.6.0", file, { current: "0.6.0" }), "");
    assert.equal(await selfInstall("0.5.0", file, { current: "0.6.0" }), "", "不降级");
    await assert.rejects(selfInstall("0.8.0", file, { current: "0.6.0" }), /sha256 对不上/);
    assert.match(readFileSync(file, "utf8"), /0\.6\.0/);
    assert.equal(await selfInstall("0.7.0", file, { current: "0.6.0" }), "0.7.0");
    assert.equal(readFileSync(file, "utf8"), body);
    assert.equal(statSync(file).mode & 0o777, 0o755);
  } finally {
    delete process.env.HXAIOA_GITHUB_BASE;
    await srv.close();
  }
});

test("命令行版本与协议 CLI_VERSION, 核心 skill 的 cli 一致", async () => {
  const { VERSION } = await import("../src/http.mjs");
  const { CLI_VERSION } = await import("../src/proto.mjs");
  const ts = readFileSync(fileURLToPath(new URL("../../protocol/src/v1/agent-skill.ts", import.meta.url)), "utf8");
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../../skills/hx-aioa/manifest.json", import.meta.url)), "utf8"));
  assert.equal(VERSION, CLI_VERSION);
  assert.ok(ts.includes(`CLI_VERSION = "${VERSION}"`));
  assert.equal(manifest.cli, VERSION);
});

test("SHA256SUMS 解析与 skill 包检查", async () => {
  const { checkBundle, githubSource, parseSums } = await import("../src/release.mjs");
  const h = "ab".repeat(32);
  assert.deepEqual([...parseSums(`${h}  a.json\n${h} *b.mjs\nbad line\n`)], [["a.json", h], ["b.mjs", h]]);
  assert.throws(() => checkBundle({ name: "x", version: "1.0", files: { "a/../b": "" } }, "x", "1.0", "t"), /不安全/);
  assert.throws(() => checkBundle({ name: "y", version: "1.0", files: { a: "" } }, "x", "1.0", "t"), /内容不对/);
  assert.deepEqual(githubSource("https://raw.githubusercontent.com/o/r/main/p/skill/"), { repo: "o/r", ref: "main", dir: "p/skill" });
  assert.equal(githubSource("https://example.com/x"), null);
});
