// #1033 切片4: 版本号给脚本解析; help 与 docs/client/cli.md 跟命令名单同步, 漏写即红
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CTX_COMMANDS } from "../src/ctx.mjs";
import { VERSION } from "../src/http.mjs";
import { home, run } from "./helpers.mjs";

const MAIN_SRC = readFileSync(new URL("../src/main.mjs", import.meta.url), "utf8");
const DOC = readFileSync(new URL("../../docs/client/cli.md", import.meta.url), "utf8");
// 没有服务端也要能跑: 指向一个不会被请求的地址
const NO_SERVER = "http://127.0.0.1:9";

/** main.mjs 里 COMMANDS 表的键, 加上不进表的 version 与 help。 */
function topCommands() {
  const block = MAIN_SRC.slice(MAIN_SRC.indexOf("const COMMANDS = {"), MAIN_SRC.indexOf("\n};", MAIN_SRC.indexOf("const COMMANDS = {")));
  const names = [...block.matchAll(/^ {2}(?:async )?([a-z]+)[:(]/gm)].map((m) => m[1]);
  assert.ok(names.length > 15, "没解析出 COMMANDS 表");
  return [...names, "version", "help"];
}

const mentions = (text, prefix, name) => new RegExp(`${prefix}(?:[^\\n]*[ |])?${name}\\b`).test(text);

test("--version, -v, version 都只打印纯版本号一行, 不需要登录", async () => {
  for (const arg of ["--version", "-v", "version"]) {
    const r = await run(home(), NO_SERVER, [arg]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, `${VERSION}\n`, arg);
    assert.match(r.stdout.trim(), /^\d+\.\d+\.\d+$/);
  }
});

test("顶层 help 写到了每个顶层命令与每个 ctx 子命令", async () => {
  const help = (await run(home(), NO_SERVER, ["help"])).stdout;
  for (const name of topCommands()) assert.ok(mentions(help, "hxaioa ", name), `help 漏了 ${name}`);
  for (const name of CTX_COMMANDS) assert.ok(mentions(help, "hxaioa ctx ", name), `help 漏了 ctx ${name}`);
});

test("hxaioa ctx 的用法写到了每个子命令", async () => {
  const usage = (await run(home(), NO_SERVER, ["ctx"])).stdout;
  for (const name of CTX_COMMANDS) assert.ok(mentions(usage, "hxaioa ctx ", name), `ctx 用法漏了 ${name}`);
});

test("docs/client/cli.md 能力清单与命令名单一致", () => {
  for (const name of topCommands()) assert.ok(DOC.includes(`\`hxaioa ${name}\``), `docs/client/cli.md 漏了 ${name}`);
  for (const name of CTX_COMMANDS) assert.ok(DOC.includes(`\`hxaioa ctx ${name}\``), `docs/client/cli.md 漏了 ctx ${name}`);
  assert.ok(DOC.includes(`hxaioa ${VERSION}`), "docs/client/cli.md 状态行的版本号没跟上");
});
