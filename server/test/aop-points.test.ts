import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { AOP_OP_POINTS, AOP_POINTS, aopOpDef, type AopPointDef } from "@hx-aioa/protocol";
// @ts-expect-error 巡检尺子是无类型的 .mjs
import { topKeys } from "../../tools/arch-patrol/aop.mjs";
// @ts-expect-error 同上
import { blockAfter } from "../../tools/arch-patrol/repo.mjs";

// 切点登记表 (#1168): AOP_POINTS 的键与运行时登记的切点 (服务端 GrantPoints 键 + CLI 的 POINT_* 常量) 是同一套, 每个切点契约齐全
const ROOT = new URL("../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, ROOT), "utf8");
const cliFiles = (dir: string): string[] =>
  readdirSync(new URL(dir, ROOT), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? cliFiles(`${dir}${d.name}/`) : /\.m?js$/.test(d.name) ? [`${dir}${d.name}`] : []));

test("AOP_POINTS 键集合 == GrantPoints 键 + CLI 切点", () => {
  const server: string[] = topKeys(blockAfter(read("server/src/ctx/grant-points.ts"), "export type GrantPoints")?.text);
  const cli = cliFiles("cli/src/").flatMap((f) => [...read(f).matchAll(/\bconst\s+POINT_\w+\s*=\s*"([a-z][\w.-]+)"/g)].map((m) => m[1]!));
  assert.ok(server.length > 50 && cli.length > 0);
  assert.deepEqual(Object.keys(AOP_POINTS).sort(), [...new Set([...server, ...cli])].sort());
});

test("op 模板切点 (#1168 第 2 块): GrantPoints 有 [x: AopOpPoint] 模板索引, AOP_OP_POINTS 每段一个契约, 具体 op 切点按段取到它", () => {
  assert.match(read("server/src/ctx/grant-points.ts"), /^ {2}\[\w+: AopOpPoint\]: \{ in: OpRunIn; out: \{ res: Response \} \};$/m);
  assert.deepEqual(Object.keys(AOP_OP_POINTS), ["op.*.run"]);
  assert.equal(aopOpDef("op.msg.send.run"), AOP_OP_POINTS["op.*.run"]);
  assert.equal(aopOpDef("op.gateway.agent-rename.run"), AOP_OP_POINTS["op.*.run"]);
  assert.equal(aopOpDef("agent.grant.issue"), undefined);
});

test("每个切点的契约齐全: 运行端, 主体, 每个字段 type + kind, core 与议题; reach / subjectAt 形状对", () => {
  const KINDS = ["ctx", "list", "scalar", "trail"];
  for (const [id, d] of Object.entries({ ...AOP_POINTS, ...AOP_OP_POINTS } as Record<string, AopPointDef>)) {
    assert.ok(["server", "client", "both"].includes(d.run), id);
    assert.ok(d.subject && d.core.startsWith("core:") && /^#\d+$/.test(d.issue), id);
    for (const f of [...Object.values(d.input), ...Object.values(d.output)]) assert.ok(f.type && KINDS.includes(f.kind), id);
    for (const r of d.reach ?? []) assert.ok(["room-owner", "deploy-owner", "agent-issuer"].includes(r), id);
    if (d.subjectAt) assert.ok(d.subjectAt.split(".")[0]! in d.input, `${id} 的 subjectAt ${d.subjectAt} 不在入参里`);
  }
});
