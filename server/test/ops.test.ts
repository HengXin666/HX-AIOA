import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OP_GROUPS, OP_PERMS, OPS, opAgentReady } from "@hx-aioa/protocol";
import { CTX_COMMANDS } from "../../cli/src/ctx.mjs";

// Agent 能力登记表 (#1042 P1): CLI 的两份命令名单与登记表逐个对上, 加了命令没登记 (或登记了不存在的命令) 即红
const MAIN_SRC = readFileSync(new URL("../../cli/src/main.mjs", import.meta.url), "utf8");
const CLI = "hxaioa ";
const CTX = "hxaioa ctx ";
// COMMANDS 里的 ctx 只是外接令牌子命令的入口, 由每个 ctx op 覆盖; version 与 help 不进表但是命令
const NAMESPACE = "ctx";

function topCommands(): string[] {
  const start = MAIN_SRC.indexOf("const COMMANDS = {");
  const block = MAIN_SRC.slice(start, MAIN_SRC.indexOf("\n};", start));
  const names = [...block.matchAll(/^ {2}(?:async )?([a-z]+)[:(]/gm)].map((m) => m[1]!);
  assert.ok(names.length > 15, "没解析出 COMMANDS 表");
  return [...names.filter((n) => n !== NAMESPACE), "version", "help"];
}

const nameAfter = (cli: string, prefix: string) => cli.slice(prefix.length).split(/\s/)[0]!;

function registered(): { top: Set<string>; ctx: Set<string> } {
  const top = new Set<string>();
  const ctx = new Set<string>();
  for (const op of OPS)
    for (const cli of [op.surfaces.cli, op.surfaces.alias]) {
      if (!cli) continue;
      assert.ok(cli.startsWith(CLI), `${op.id} 的命令不是 hxaioa 开头: ${cli}`);
      if (cli.startsWith(CTX)) ctx.add(nameAfter(cli, CTX));
      else top.add(nameAfter(cli, CLI));
    }
  return { top, ctx };
}

const sorted = (s: Iterable<string>) => [...s].sort();

test("登记表覆盖 cli/src/main.mjs 的每个顶层命令, 不多不少", () => {
  assert.deepEqual(sorted(registered().top), sorted(new Set(topCommands())));
});

test("登记表覆盖 cli/src/ctx.mjs 的每个 ctx 子命令, 不多不少", () => {
  assert.deepEqual(sorted(registered().ctx), sorted(new Set(CTX_COMMANDS as string[])));
});

test("每行都齐: id 唯一且是 分组.动作, 分组与权限有说明, 有说明, 有成本, 至少一个面", () => {
  const groups = new Set(OP_GROUPS.map((g) => g.id));
  const perms = new Set(OP_PERMS.map((p) => p.id));
  const ids = new Set<string>();
  for (const op of OPS) {
    assert.ok(!ids.has(op.id), `id 重复: ${op.id}`);
    ids.add(op.id);
    assert.ok(op.id.startsWith(`${op.group}.`), `${op.id} 不在分组 ${op.group} 下`);
    assert.ok(groups.has(op.group), `${op.id} 的分组没有说明`);
    assert.ok(perms.has(op.perm), `${op.id} 的权限没有说明`);
    assert.ok(op.title.trim().length > 0, `${op.id} 缺说明`);
    assert.ok(Number.isInteger(op.cost.requests) && op.cost.requests >= 0, `${op.id} 的请求数不对`);
    if (op.mode === "wait") assert.ok(op.cost.wait, `${op.id} 是等待类却没写推还是拉`);
    assert.ok(op.surfaces.cli || op.surfaces.http || op.surfaces.web, `${op.id} 一个面都没有`);
  }
});

test("有 Agent 暂不可用的 op (文档页要露出缺口), 管理类都标了敏感", () => {
  assert.ok(OPS.some((o) => !opAgentReady(o)));
  for (const op of OPS.filter((o) => o.group === "admin" && o.id !== "admin.profile")) assert.ok(op.sensitive, `${op.id} 没标敏感`);
});
