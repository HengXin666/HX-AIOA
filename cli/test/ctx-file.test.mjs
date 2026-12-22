// hxaioa ctx file (#1047): 假服务端测 按 seq / 文件 id 换地址, 下载到本地, 不覆盖, --json 带 sha256, 服务端拒绝原样报出
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { PATH_CTX_FILE, destOf, fileTarget } from "../src/ctx-file.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const DATA = "/api/v1/files/f_1/data";
const LINK = { url: `${DATA}?t=sig&e=9&n=a.png`, expires: Date.now() + 60_000, name: "a.png", mime: "image/png", size: BYTES.length };

async function logged(handler) {
  const srv = await fakeServer((r) => {
    if (r.path === `${CTX}/me`) return { json: ME };
    if (r.path === DATA) return { text: BYTES, headers: { "Content-Type": "application/octet-stream" } };
    return handler(r);
  });
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

test("参数: 纯数字是 seq, file:<id> 与 f_xxx 是文件 id; 存放位置按 -o", () => {
  assert.equal(fileTarget("#42"), `${PATH_CTX_FILE}/42`);
  assert.equal(fileTarget("file:f_ab"), `${PATH_CTX_FILE}/f_ab`);
  assert.equal(fileTarget("f_ab"), `${PATH_CTX_FILE}/f_ab`);
  assert.throws(() => fileTarget(""), /缺少 seq 或文件 id/);
  const d = mkdtempSync(join(tmpdir(), "hxf-"));
  assert.equal(destOf(d, "a.png", "x"), join(d, "a.png"));
  assert.equal(destOf(join(d, "b.png"), "a.png", "x"), join(d, "b.png"));
  assert.equal(destOf(d, "../../etc/passwd", "x"), join(d, ".._.._etc_passwd"));
  assert.equal(destOf(d, "..", "x"), join(d, "x"));
});

test("ctx file <seq>: 一次换地址, 地址不带令牌, 存到 -o 目录用原名, 打印路径; 已存在不覆盖, --force 覆盖", async () => {
  const { srv, dir } = await logged((r) => (r.path === `${CTX}/file/42` && r.method === "GET" ? { json: LINK } : undefined));
  const outDir = mkdtempSync(join(tmpdir(), "hxf-"));
  try {
    const r = await run(dir, srv.base, ["ctx", "file", "#42", "-o", outDir]);
    assert.equal(r.code, 0, r.stderr);
    const saved = join(outDir, "a.png");
    assert.equal(r.stdout, `${saved}\n`);
    assert.deepEqual(readFileSync(saved), BYTES);
    assert.equal(srv.reqs.filter((x) => x.path === `${CTX}/file/42`).length, 1);
    const dl = srv.reqs.find((x) => x.path === DATA);
    assert.equal(dl.headers.authorization, undefined, "下载地址自带票据, 不带令牌");
    const again = await run(dir, srv.base, ["ctx", "file", "42", "-o", outDir]);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /已存在/);
    writeFileSync(saved, "old");
    assert.equal((await run(dir, srv.base, ["ctx", "file", "42", "-o", outDir, "--force"])).code, 0);
    assert.deepEqual(readFileSync(saved), BYTES);
  } finally {
    await srv.close();
  }
});

test("ctx file <文件 id> -o 文件路径 --json: 给 path, name, mime, size, sha256", async () => {
  const { srv, dir } = await logged((r) => (r.path === `${CTX}/file/f_1` ? { json: LINK } : undefined));
  const sub = join(mkdtempSync(join(tmpdir(), "hxf-")), "sub");
  mkdirSync(sub);
  try {
    const r = await run(dir, srv.base, ["ctx", "file", "file:f_1", "-o", join(sub, "x.png"), "--json"]);
    assert.equal(r.code, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.deepEqual(j, { path: join(sub, "x.png"), name: "a.png", mime: "image/png", size: BYTES.length, sha256: createHash("sha256").update(BYTES).digest("hex") });
  } finally {
    await srv.close();
  }
});

test("服务端 403 原样报出, 不留文件", async () => {
  const { srv, dir } = await logged((r) => (r.path === `${CTX}/file/7` ? { status: 403, json: { error: "无权读这个群" } } : undefined));
  const outDir = mkdtempSync(join(tmpdir(), "hxf-"));
  try {
    const r = await run(dir, srv.base, ["ctx", "file", "7", "-o", outDir]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /403 无权读这个群/);
    assert.equal(existsSync(join(outDir, "a.png")), false);
  } finally {
    await srv.close();
  }
});
