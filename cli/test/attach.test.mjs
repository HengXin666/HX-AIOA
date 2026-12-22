// send --file / ctx send --file (#1033 片3): 假服务端测 判 mime, 两步传, 分片, 多文件, 逐文件失败不丢整单, 超限报错
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FILE_TEXT_PREFIX, mimeOf } from "../src/attach.mjs";
import { fakeServer, home, run } from "./helpers.mjs";

const CTX = "/api/v1/ctx";
const ME = { id: "ctx_ab12", name: "Codex", scope: { kind: "room", channel: "g1" }, perms: ["read", "send"], triggers: [], expires: 1_800_000_000_000, head: 1 };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function files() {
  const d = mkdtempSync(join(tmpdir(), "hxaioa-files-"));
  const at = (name, body) => (writeFileSync(join(d, name), body), join(d, name));
  mkdirSync(join(d, "目录"));
  return { d, png: at("截图.png", PNG), txt: at("说明.txt", "你好\n"), noext: at("blob", PNG), big: at("大.bin", Buffer.alloc(10, 7)), empty: at("空.txt", ""), dir: join(d, "目录"), gone: join(d, "没有.txt") };
}

// 假文件接口: 登记回上传地址 (名字带 "大" 的走分片, 每片 4 字节), PUT 记字节, 发消息回 seq; tooBig 的名字回 413
function fileServer(prefix, { tooBig = "", extra } = {}) {
  let id = 0;
  let seq = 100;
  const made = new Map();
  return async (r) => {
    if (extra) {
      const x = await extra(r);
      if (x) return x;
    }
    if (r.method === "POST" && r.path === `${prefix}/files`) {
      if (r.body.name === tooBig) return { status: 413, json: { error: "超过 95 MB 的文件只能分片传到 Drive" } };
      const file = { id: `f_${++id}`, name: r.body.name, size: r.body.size, mime: r.body.mime };
      made.set(file.id, file);
      if (r.body.name.startsWith("大")) return { json: { file, upload: `/api/v1/files/${file.id}/chunk?t=x`, expires: 1, chunks: { size: 4, count: Math.ceil(file.size / 4) } } };
      return { json: { file, upload: `/api/v1/files/${file.id}/data?t=x`, expires: 1 } };
    }
    if (r.method === "PUT" && r.path.endsWith("/data")) return { json: { ok: true, size: r.raw.length } };
    if (r.method === "PUT" && r.path.endsWith("/chunk")) return { json: { receipt: `r${r.query.i}:${r.raw.length}` } };
    const commit = /\/files\/([^/]+)\/commit$/.exec(r.path);
    if (r.method === "POST" && commit) return { json: { file: made.get(commit[1]) } };
    if (r.method === "POST" && (r.path === `${CTX}/send` || r.path === "/api/v1/messages")) return { json: { seq: ++seq, ts: 1 } };
    return undefined;
  };
}

async function ctxLogged(handler) {
  const srv = await fakeServer((r) => (r.path === `${CTX}/me` ? { json: ME } : handler(r)));
  const dir = home();
  assert.equal((await run(dir, srv.base, ["ctx", "login", srv.base, "hxc_t"])).code, 0);
  return { srv, dir };
}

const sends = (srv, path) => srv.reqs.filter((r) => r.method === "POST" && r.path === path).map((r) => r.body);

test("mimeOf: 扩展名优先, 认不出看文件头, 都不行 octet-stream", () => {
  assert.equal(mimeOf("a.PNG"), "image/png");
  assert.equal(mimeOf("a.md"), "text/markdown");
  assert.equal(mimeOf("blob", PNG), "image/png");
  assert.equal(mimeOf("blob", Buffer.from("RIFF0000WEBP")), "image/webp");
  assert.equal(mimeOf("a.xyz", Buffer.from("hello")), "application/octet-stream");
});

test("ctx send --file: 图片与普通文件各一条, 正文跟第一个文件, 字节原样 PUT, 每条带 file 与各自 cid", async () => {
  const f = files();
  const { srv, dir } = await ctxLogged(fileServer(CTX));
  try {
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "看图", "--file", f.png, "--file", f.txt, "--cid", "c1", "--reply", "7"]);
    assert.equal(r.code, 0, r.stderr);
    const regs = sends(srv, `${CTX}/files`);
    assert.deepEqual(regs, [{ name: "截图.png", size: PNG.length, mime: "image/png", room: "g1" }, { name: "说明.txt", size: 7, mime: "text/plain", room: "g1" }]);
    const puts = srv.reqs.filter((x) => x.method === "PUT");
    assert.deepEqual(puts.map((x) => [x.headers["content-type"], x.raw.length]), [["image/png", PNG.length], ["text/plain", 7]]);
    assert.equal(puts[0].headers.authorization, undefined, "上传地址自带票据, 不带令牌");
    const msgs = sends(srv, `${CTX}/send`);
    assert.deepEqual(msgs.map((m) => [m.text, m.file, m.cid, m.reply]), [["看图", "f_1", "c1", 7], [FILE_TEXT_PREFIX + "说明.txt", "f_2", "c1#1", 7]]);
    assert.equal(r.stdout, "已发送 #101 附件 截图.png (image/png)\n已发送 #102 附件 说明.txt (text/plain)\n");
  } finally {
    await srv.close();
  }
});

test("ctx send --file 没写正文: 不读标准输入, 正文是 [文件] 名字; 无扩展名按文件头判图片", async () => {
  const f = files();
  const { srv, dir } = await ctxLogged(fileServer(CTX));
  try {
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "--file", f.noext]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(sends(srv, `${CTX}/files`)[0].mime, "image/png");
    assert.equal(sends(srv, `${CTX}/send`)[0].text, FILE_TEXT_PREFIX + "blob");
  } finally {
    await srv.close();
  }
});

test("ctx send --file 大文件: 按服务端给的分片逐片 PUT (&i=), 回执按序提交", async () => {
  const f = files();
  const { srv, dir } = await ctxLogged(fileServer(CTX));
  try {
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "--file", f.big]);
    assert.equal(r.code, 0, r.stderr);
    const chunks = srv.reqs.filter((x) => x.method === "PUT");
    assert.deepEqual(chunks.map((x) => [x.query.i, x.raw.length]), [["0", 4], ["1", 4], ["2", 2]]);
    assert.deepEqual(sends(srv, `${CTX}/files/f_1/commit`), [{ receipts: ["r0:4", "r1:4", "r2:2"] }]);
    assert.equal(sends(srv, `${CTX}/send`)[0].file, "f_1");
  } finally {
    await srv.close();
  }
});

test("ctx send --file 部分失败: 不存在 / 目录 / 空 / 超限逐个报, 其余照发, 正文跟第一个成功的, 退出码 1", async () => {
  const f = files();
  const { srv, dir } = await ctxLogged(fileServer(CTX, { tooBig: "说明.txt" }));
  try {
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "两个", "--file", f.gone, "--file", f.dir, "--file", f.empty, "--file", f.txt, "--file", f.png]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, new RegExp(`文件没发出去 ${f.gone}: 文件不存在`));
    assert.match(r.stderr, /目录: 不是文件/);
    assert.match(r.stderr, /空\.txt: 文件是空的/);
    assert.match(r.stderr, /说明\.txt: 413 超过 95 MB/);
    const msgs = sends(srv, `${CTX}/send`);
    assert.deepEqual(msgs.map((m) => [m.text, m.file]), [["两个", "f_1"]]);
  } finally {
    await srv.close();
  }
});

test("ctx send --file 全部失败: 正文单独发出不丢, --json 给 sent 与 failed", async () => {
  const f = files();
  const { srv, dir } = await ctxLogged(fileServer(CTX));
  try {
    const r = await run(dir, srv.base, ["ctx", "send", "g1", "只剩正文", "--file", f.gone, "--json"]);
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.sent.map((m) => m.seq), [101]);
    assert.equal(out.failed[0].error, "文件不存在");
    assert.deepEqual(sends(srv, `${CTX}/send`).map((m) => [m.text, m.file]), [["只剩正文", undefined]]);
  } finally {
    await srv.close();
  }
});

test("群密钥 send --file: 登记带 -c 群, 标题与 covers 只跟第一条, 同样逐文件发", async () => {
  const f = files();
  const srv = await fakeServer(fileServer("/api/v1"));
  try {
    const r = await run(home(), srv.base, ["send", "日报", "-c", "g2", "--title", "标题", "--covers", "5", "--file", f.png, "--file", f.txt]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(sends(srv, "/api/v1/files").map((x) => [x.name, x.channel, x.mime]), [["截图.png", "g2", "image/png"], ["说明.txt", "g2", "text/plain"]]);
    const msgs = sends(srv, "/api/v1/messages");
    assert.deepEqual(msgs, [
      { channel: "g2", title: "标题", covers: [5], text: "日报", file: "f_1" },
      { channel: "g2", text: FILE_TEXT_PREFIX + "说明.txt", file: "f_2" },
    ]);
  } finally {
    await srv.close();
  }
});

test("report --file 仍按一个文件读正文", async () => {
  const f = files();
  const srv = await fakeServer((r) => (r.path === "/api/v1/events" ? { json: { seq: 1 } } : undefined));
  try {
    const r = await run(home(), srv.base, ["report", "--title", "周报", "--file", f.txt]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(srv.reqs.at(-1).body.data.markdown, "你好\n");
  } finally {
    await srv.close();
  }
});
