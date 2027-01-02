#!/usr/bin/env node
// 派活急停守门 (#2424): server/src 里往 Agent 发东西的调用 (经切点发活 ctx.dispatch.send, 开桥接 ctx.dispatch.bridge, 桥接转发 core.ctx.forward)
// 所在的那一段顶层声明里必须先过 passGate (切点 ctx.dispatch.gate), 不然主人开 "暂停所有派活" 时漏一个出口
//   node tools/check-dispatch-gate.mjs              核对当前树
//   node tools/check-dispatch-gate.mjs --self-test  规则正反例自测
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SRC = "server/src/";
const SCRIPT = /\.(ts|mts|cts)$/;
const TEST = /(^|\/)(test|tests)\/|\.(test|spec)\.[cm]?ts$/;
// 出口: 切点调用写在同一行, 转发 core 直调
export const SINKS = [/aop\.run\([^\n]*"ctx\.dispatch\.(send|bridge)"/, /\bcore\.ctx\.forward\(/];
export const GATE = /\b(passGate|gateMention)\(/; // gateMention (#2577): 群里 @ 转发过门并记下被拦的那条
// 顶层声明从第 0 列开始 (仓库统一格式化)
const DECL = /^(export\s+)?(default\s+)?(async\s+)?(function|const|let|class)\b/;

/** 一个文件里没过急停门的出口: [行号, 那一行]。 */
export function ungated(text) {
  const lines = text.split("\n");
  const out = [];
  let start = 0;
  const flush = (end) => {
    const body = lines.slice(start, end).join("\n");
    if (GATE.test(body)) return;
    for (let i = start; i < end; i++) if (SINKS.some((re) => re.test(lines[i]))) out.push([i + 1, lines[i].trim()]);
  };
  lines.forEach((l, i) => {
    if (i > start && DECL.test(l)) {
      flush(i);
      start = i;
    }
  });
  flush(lines.length);
  return out;
}

function selfTest() {
  const ok = [
    'export async function a(core) {\n  if (await passGate(core, x)) return;\n  return aop.run(core, "ctx.dispatch.send", x, sendCore(core));\n}',
    "export async function f(core, x) {\n  if (await passGate(core, g)) return { handled: true };\n  return aop.run(core, FORWARD, x, (y) => core.ctx.forward(y));\n}",
    "export const f = async (core, x) => ((await gateMention(core, x)) ? { handled: true } : aop.run(core, FORWARD, x, (y) => core.ctx.forward(y)));",
    'const DEF = { "ctx.dispatch.bridge": async (hub, jp, next) => next() };',
  ];
  const bad = [
    'export async function a(core) {\n  return aop.run(core, "ctx.dispatch.send", x, sendCore(core));\n}',
    'async function g(core) {\n  await passGate(core, x);\n}\nasync function h(core) {\n  return core.ctx.store.batchGrants(() => aop.run(core, "ctx.dispatch.bridge", { grant, req }, bridgeCore(core)));\n}',
    "export const forwardMention = (core, x) => aop.run(core, FORWARD, x, (y) => core.ctx.forward(y));",
  ];
  const fails = [...ok.filter((t) => ungated(t).length).map((t) => `误报: ${t.split("\n")[0]}`), ...bad.filter((t) => !ungated(t).length).map((t) => `漏报: ${t.split("\n")[0]}`)];
  if (fails.length) {
    console.error(fails.join("\n"));
    process.exit(1);
  }
  console.log(`派活急停守门自测通过 (${ok.length} 正例, ${bad.length} 反例)`);
}

function main() {
  const files = execFileSync("git", ["ls-files", SRC], { encoding: "utf8" }).split("\n").filter((f) => SCRIPT.test(f) && !TEST.test(f));
  const hits = files.flatMap((f) => ungated(readFileSync(f, "utf8")).map(([n, l]) => `${f}:${n}: ${l}`));
  if (hits.length) {
    console.error(`这些往 Agent 发东西的调用所在声明里没先过 passGate (切点 ctx.dispatch.gate, #2424), 急停管不住:\n${hits.join("\n")}`);
    process.exit(1);
  }
  console.log(`派活急停守门通过 (${files.length} 个文件)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.argv.includes("--self-test") ? selfTest() : main();
