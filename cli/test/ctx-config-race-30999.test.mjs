// #30999: 监听写游标与别的进程并发改 ctx.json 时, 登录令牌不能被冲掉
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CONFIG = new URL("../src/config.mjs", import.meta.url).href;
const WRITER = `
const { saveCtxProfile } = await import(${JSON.stringify(CONFIG)});
const field = process.argv[1];
for (let i = 0; i < 200; i++) saveCtxProfile("default", { [field]: i, ["pad_" + field]: "x".repeat(20000) });
`;

const run = (home, field) =>
  new Promise((ok, bad) => {
    const p = spawn(process.execPath, ["--input-type=module", "-e", WRITER, field], { env: { ...process.env, HXAIOA_HOME: home }, stdio: "inherit" });
    p.on("exit", (code) => (code === 0 ? ok() : bad(new Error(`${field} 写入进程退出码 ${code}`))));
  });

test("三个进程并发写游标, 副本和 watch 游标, 令牌与每个字段都保留", async () => {
  const home = mkdtempSync(join(tmpdir(), "hxaioa-30999-"));
  const file = join(home, "ctx.json");
  writeFileSync(file, JSON.stringify({ profiles: { default: { server: "https://s", token: "hxc_T", cursor: 0 } } }));
  await Promise.all(["cursor", "relay", "watchCursor"].map((f) => run(home, f)));
  const d = JSON.parse(readFileSync(file, "utf8")).profiles.default;
  assert.equal(d.token, "hxc_T");
  assert.equal(d.server, "https://s");
  assert.deepEqual([d.cursor, d.relay, d.watchCursor], [199, 199, 199]);
});

test("ctx.json 坏了就报错, 不把它当空对象写回", async () => {
  const home = mkdtempSync(join(tmpdir(), "hxaioa-30999-"));
  const file = join(home, "ctx.json");
  writeFileSync(file, '{"profiles":{"default":{"token":"hxc_T"');
  await assert.rejects(run(home, "cursor"));
  assert.equal(readFileSync(file, "utf8"), '{"profiles":{"default":{"token":"hxc_T"');
});
