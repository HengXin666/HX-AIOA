import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// 探针是纯 node 脚本 (tools/), 这里直接引它的模块测环形缓冲, 接回补发, 流控与文件传输
import { Ring, takeNew } from "../../tools/probe-term-ring.mjs";
import { createTerminals } from "../../tools/probe-term.mjs";
import { createFs } from "../../tools/probe-fs.mjs";

type F = Record<string, any>;
const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

test("环形缓冲: 回绕后按序号取, 早于缓冲的标 trunc", () => {
  const r = new Ring(8);
  r.push(bytes("abcde"));
  assert.deepEqual([r.base, r.end], [0, 5]);
  r.push(bytes("fghij"));
  assert.deepEqual([r.base, r.end], [2, 10]);
  assert.deepEqual({ ...r.since(4), data: text(r.since(4).data) }, { from: 4, data: "efghij", trunc: false });
  assert.deepEqual({ ...r.since(0), data: text(r.since(0).data) }, { from: 2, data: "cdefghij", trunc: true });
  assert.equal(text(r.since(99).data), "");
  r.push(bytes("0123456789XY"));
  assert.equal(text(r.since(0).data), "456789XY");
  assert.deepEqual(takeNew(10, 8, 5), { skip: 2, gap: false });
  assert.deepEqual(takeNew(10, 12, 5), { skip: 0, gap: true });
});

function fakeTerm(opts: F = {}) {
  const sent: F[] = [];
  const ptys: F[] = [];
  let t = 0;
  const terms = createTerminals((f: F) => sent.push(f), {
    now: () => t,
    keepMs: 1000,
    spawnPty: (_f: F, onData: (b: Buffer) => void) => {
      const p = { onData, input: [] as string[], paused: false, killed: false, write: (b: Buffer) => p.input.push(b.toString()), resize() {}, kill: () => (p.killed = true), pause: () => (p.paused = true), resume: () => (p.paused = false) };
      ptys.push(p);
      return p;
    },
    ...opts,
  });
  return { terms, sent, ptys, tick: (ms: number) => (t += ms) };
}
const outOf = (sent: F[]) => sent.filter((f) => f.t === "term").map((f) => Buffer.from(f.d, "base64").toString()).join("");

test("探针会话: 脱离期间的输出进缓冲, 凭证接回后从序号补发, 不丢不重, 凭证每次换新", () => {
  const { terms, sent, ptys } = fakeTerm();
  terms.handle({ t: "term_open", sid: "s", cols: 80, rows: 24 });
  const ready = sent.shift()!;
  assert.equal(ready.t, "term_ready");
  assert.equal(ready.from, 0);
  ptys[0].onData(Buffer.from("hello "));
  assert.equal(outOf(sent.splice(0)), "hello ");
  terms.handle({ t: "term_detach", sid: "s" });
  ptys[0].onData(Buffer.from("world"));
  assert.deepEqual(sent, []);
  terms.handle({ t: "term_attach", sid: "s", resume: "bad", from: 6 });
  assert.equal(sent.shift()!.t, "term_close");
  // 坏凭证不影响会话本身
  terms.handle({ t: "term_attach", sid: "s", resume: ready.resume, from: 6 });
  const again = sent.shift()!;
  assert.deepEqual([again.t, again.from, again.trunc], ["term_ready", 6, undefined]);
  assert.notEqual(again.resume, ready.resume);
  assert.equal(sent[0].seq, 6);
  assert.equal(outOf(sent.splice(0)), "world");
  // 回包丢了: 客户端还拿旧凭证 (上一张) 也能接回; 用当前凭证接回后, 更早的作废
  terms.handle({ t: "term_detach", sid: "s" });
  terms.handle({ t: "term_attach", sid: "s", resume: ready.resume, from: 11 });
  const third = sent.shift()!;
  assert.equal(third.t, "term_ready");
  terms.handle({ t: "term_detach", sid: "s" });
  terms.handle({ t: "term_attach", sid: "s", resume: third.resume, from: 11 });
  assert.equal(sent.shift()!.t, "term_ready");
  terms.handle({ t: "term_detach", sid: "s" });
  terms.handle({ t: "term_attach", sid: "s", resume: ready.resume, from: 11 });
  assert.equal(sent.shift()!.t, "term_close");
  terms.handle({ t: "term_attach", sid: "s", resume: third.resume, from: 11 });
  assert.equal(sent.shift()!.t, "term_ready");
  terms.handle({ t: "term", sid: "s", d: Buffer.from("ls\n").toString("base64") });
  assert.deepEqual(ptys[0].input, ["ls\n"]);
  terms.stop();
});

test("探针会话: 未确认超过窗口暂停读 pty, 确认后恢复; 脱离超过保留时长才结束", () => {
  const { terms, sent, ptys, tick } = fakeTerm();
  terms.handle({ t: "term_open", sid: "s", cols: 80, rows: 24 });
  // 从没回过 term_ack 的客户端 (旧安卓端) 不做流控, 否则输出多了就卡死
  terms.handle({ t: "term_open", sid: "old", cols: 80, rows: 24 });
  ptys[1].onData(Buffer.alloc(600 * 1024, 65));
  assert.equal(ptys[1].paused, false);
  terms.handle({ t: "term_ack", sid: "s", seq: 0 });
  sent.length = 0;
  ptys[0].onData(Buffer.alloc(600 * 1024, 65));
  assert.equal(ptys[0].paused, true);
  const end = sent.at(-1)!.seq + Buffer.from(sent.at(-1)!.d, "base64").length;
  terms.handle({ t: "term_ack", sid: "s", seq: end });
  assert.equal(ptys[0].paused, false);
  terms.handle({ t: "term_detach", sid: "s" });
  tick(500);
  terms.sweep();
  assert.equal(ptys[0].killed, false);
  tick(600);
  terms.sweep();
  assert.equal(ptys[0].killed, true);
  assert.equal(sent.at(-1)!.t, "term_close");
  terms.stop();
});

test("探针会话: 缓冲被覆盖时接回补发全部缓冲并标 trunc; 工作台终端不做流控", () => {
  const { terms, sent, ptys } = fakeTerm();
  terms.handle({ t: "term_open", sid: "s", cols: 80, rows: 24 });
  const { resume } = sent.shift()!;
  terms.handle({ t: "term_detach", sid: "s" });
  ptys[0].onData(Buffer.alloc(1024 * 1024 + 10, 66));
  terms.handle({ t: "term_attach", sid: "s", resume, from: 0 });
  const r = sent.shift()!;
  assert.deepEqual([r.from, r.trunc], [10, true]);
  terms.stop();
  const agent = fakeTerm({ flow: false });
  agent.terms.handle({ t: "term_open", sid: "a", cols: 80, rows: 24 });
  agent.ptys[0].onData(Buffer.alloc(900 * 1024, 67));
  assert.equal(agent.ptys[0].paused, false);
  agent.terms.stop();
});

async function until(sent: F[], pred: (f: F) => boolean, ms = 2000): Promise<F> {
  const t0 = Date.now();
  for (;;) {
    const hit = sent.find(pred);
    if (hit) return hit;
    if (Date.now() - t0 > ms) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 5));
  }
}

test("文件传输: 分块上传可断点续传, 下载按确认推进, 删除 home 被拒", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hx-fs-"));
  const sent: F[] = [];
  let live = true;
  const fs = createFs({ send: (f: F) => sent.push(f), cwdOf: () => null, live: () => live, home: dir });
  const body = Buffer.alloc(80 * 1024, 7);
  body.write("头部", 0);
  const dest = join(dir, "up.bin");
  fs.handle({ t: "fs_write", sid: "s", id: "u1", path: dest, size: body.length, fresh: true });
  assert.equal((await until(sent, (f) => f.id === "u1" && f.t === "fs_res")).off, 0);
  fs.handle({ t: "fs_data", sid: "s", id: "u1", off: 0, d: body.subarray(0, 32768).toString("base64") });
  await until(sent, (f) => f.t === "fs_ack" && f.off === 32768);
  // 断线: 传输关掉, .hxpart 留着; 新请求不带 fresh 从 32768 续
  fs.dropSession("s");
  assert.ok(existsSync(join(dir, ".up.bin.hxpart")));
  fs.handle({ t: "fs_write", sid: "s", id: "u2", path: dest, size: body.length });
  assert.equal((await until(sent, (f) => f.id === "u2" && f.t === "fs_res")).off, 32768);
  fs.handle({ t: "fs_data", sid: "s", id: "u2", off: 0, d: body.subarray(0, 10).toString("base64") });
  fs.handle({ t: "fs_data", sid: "s", id: "u2", off: 32768, d: body.subarray(32768).toString("base64") });
  await until(sent, (f) => f.id === "u2" && f.t === "fs_ack" && f.off === body.length);
  fs.handle({ t: "fs_done", sid: "s", id: "u2" });
  assert.equal((await until(sent, (f) => f.id === "u2" && f.t === "fs_res" && f.size)).path, dest);
  assert.deepEqual(readFileSync(dest), body);

  const big = Buffer.alloc(400 * 1024, 9);
  writeFileSync(join(dir, "down.bin"), big);
  fs.handle({ t: "fs_read", sid: "s", id: "d1", path: "~/down.bin" });
  await until(sent, (f) => f.id === "d1" && f.t === "fs_res");
  const chunks = new Map<number, Buffer>();
  for (;;) {
    const done = sent.find((f) => f.id === "d1" && f.t === "fs_done");
    if (done) break;
    const fresh = sent.filter((f) => f.id === "d1" && f.t === "fs_data" && !chunks.has(f.off));
    // 未确认最多 8 块
    assert.ok(fresh.length <= 8);
    if (!fresh.length) {
      await new Promise((r) => setTimeout(r, 5));
      continue;
    }
    for (const f of fresh) chunks.set(f.off, Buffer.from(f.d, "base64"));
    const got = [...chunks.values()].reduce((n, b) => n + b.length, 0);
    fs.handle({ t: "fs_ack", sid: "s", id: "d1", off: got });
  }
  assert.deepEqual(Buffer.concat([...chunks.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])), big);

  fs.handle({ t: "fs_list", sid: "s", id: "l1" });
  const l = await until(sent, (f) => f.id === "l1");
  assert.deepEqual(l.entries.map((e: F) => e.n).sort(), ["down.bin", "up.bin"]);
  fs.handle({ t: "fs_rm", sid: "s", id: "r1", path: "~" });
  assert.match((await until(sent, (f) => f.id === "r1")).err, /home/);
  live = false;
  rmSync(dir, { recursive: true, force: true });
});

test("探针安装清单: probe-term.mjs 引用的探针文件都在 install.sh 的基础 FILES 里", () => {
  const root = join(import.meta.dirname, "..", "..");
  const sh = readFileSync(join(root, "server", "public", "install.sh"), "utf8");
  const base = sh.split("\n").find((l) => /^FILES="probe\.mjs /.test(l)) ?? "";
  const src = readFileSync(join(root, "tools", "probe-term.mjs"), "utf8");
  const deps = [...src.matchAll(/"\.\/(probe-[\w-]+\.mjs)"/g)].map((m) => m[1]).filter((f) => f !== "probe-agent-platform.mjs");
  for (const f of deps) assert.ok(base.includes(f!), `install.sh 基础清单缺 ${f}`);
});
