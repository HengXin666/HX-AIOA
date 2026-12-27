#!/usr/bin/env node
// 架构巡检尺子 (#1144 部分 I, docs/design/arch-patrol.md): 每轮巡检用同一把尺子量, 只出数不做门禁, 测量永远退出 0
// 用法: node tools/arch-patrol.mjs [--json] [--out <文件>] [--diff <旧 json>] [--root <目录>] | --self-test
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { agentMetrics } from "./arch-patrol/agent.mjs";
import { aopMetrics } from "./arch-patrol/aop.mjs";
import { docsMetrics } from "./arch-patrol/docs.mjs";
import { dupMetrics } from "./arch-patrol/dup.mjs";
import { pluginMatrix, sizeMetrics } from "./arch-patrol/plugins.mjs";
import { pollMetrics } from "./arch-patrol/poll.mjs";
import { diff, summary } from "./arch-patrol/report.mjs";
import { Repo } from "./arch-patrol/repo.mjs";
import { routeMetrics } from "./arch-patrol/routes.mjs";

// 2 (#1911): 断链认 hxoad 读副本, 死接口加仓外入口与安卓包装拼接, 产品代码排除生成物
// 3 (#1144 文档面): 加 docs 组; routes.total 多认公开入口表的 GET, 路径常量认 `= 另一个常量;` 别名
const SCHEMA = 4;
// 每组的字段固定, 某组整个算不出来时这些键照样出现, 值为 null
const GROUPS = {
  agent: [["productBranches", "kindBranches", "adapterRegistry"], (r) => ({ metrics: agentMetrics(r), notes: [] })],
  aop: [["points", "contracted", "runCalls", "coreMigrated", "ratchetDirect"], aopMetrics],
  poll: [["cliWaitOps", "web", "android", "pluginEverySec", "serverAlarmUpstream"], pollMetrics],
  routes: [["total", "dead", "e2eOnly", "broken", "mechanisms", "twins", "agentNotRunOp"], routeMetrics],
  docs: [["apiStale", "apiUndocumented"], docsMetrics],
  dup: [["cliWebSockets", "legacyFiles", "pathConstCopies", "pragmaTableInfo", "kernelPluginIdFiles"], dupMetrics],
  size: [["over500", "near500"], (r) => ({ metrics: sizeMetrics(r), notes: [] })],
  plugins: [["matrix"], (r) => {
    const { metric, notes } = pluginMatrix(r);
    return { metrics: { matrix: metric }, notes };
  }],
};

function gitHead(root) {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

/** 跑全部指标; 某组抛错时该组每个键给 null, notes 写原因。 */
function measure(repo, root = ".") {
  const metrics = {};
  const notes = [...repo.notes];
  for (const [group, [keys, run]] of Object.entries(GROUPS)) {
    let got = {};
    try {
      const r = run(repo);
      got = r.metrics;
      notes.push(...r.notes);
    } catch (e) {
      notes.push(`${group}: 解析失败, 整组记 null (${e.message})`);
    }
    metrics[group] = Object.fromEntries(keys.map((k) => [k, got[k] ?? null]));
    for (const k of keys) if (got[k] == null && !notes.some((n) => n.startsWith(`${group}`))) notes.push(`${group}.${k}: 没测出来, 记 null`);
  }
  const meta = { schema: SCHEMA, generatedAt: new Date().toISOString(), gitHead: gitHead(repo.root), root, listing: repo.listing, files: repo.all.length };
  return { meta, metrics, notes };
}

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const known = new Set(["--json", "--self-test", "--out", "--diff", "--root"]);
const bad = args.filter((a, i) => a.startsWith("--") && !known.has(a)).concat(["--out", "--diff", "--root"].filter((f) => args.includes(f) && !opt(f)));
if (bad.length) {
  console.error(`用法: node tools/arch-patrol.mjs [--json] [--out <文件>] [--diff <旧 json>] [--root <目录>] | --self-test (不认识: ${bad.join(" ")})`);
  process.exit(0);
}
if (args.includes("--self-test")) {
  const { selfTest } = await import("./arch-patrol/selftest.mjs");
  const cases = selfTest();
  const failed = cases.filter(([, ok]) => !ok);
  for (const [name] of failed) console.error(`失败: ${name}`);
  if (failed.length) process.exit(1);
  console.log(`arch-patrol 自测 ${cases.length} 条通过`);
} else {
  const root = opt("--root") ?? ".";
  const report = measure(new Repo(root), root);
  const out = opt("--out");
  if (out) {
    try {
      writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);
      console.error(`JSON 已写: ${out}`);
    } catch (e) {
      console.error(`写不了 ${out}: ${e.message}`);
    }
  }
  const old = opt("--diff");
  if (old) {
    let before = null;
    try {
      before = JSON.parse(readFileSync(old, "utf8"));
    } catch (e) {
      console.error(`读不了上一轮的 JSON ${old}: ${e.message}`);
    }
    if (before) console.log(diff(before, report));
  } else if (args.includes("--json")) console.log(JSON.stringify(report, null, 1));
  else console.log(summary(report));
}
