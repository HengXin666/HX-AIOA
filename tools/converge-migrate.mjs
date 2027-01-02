#!/usr/bin/env node
// 域迁成项目 (#2541): 默认 dry-run 只打计划数量与最近的执行记录; --apply 才写库 (带刚看到的步数, 计划变了服务端拒), --rollback 回滚最近一次
// 用法: AIOA_SERVER=https://<你的服务端> AIOA_TOKEN=<主人令牌> node tools/converge-migrate.mjs [--apply | --rollback] [--json]
// 两端同一组接口: Web 我的 → 管理 → 域迁成项目, 安卓 我 → 管理 → 域迁成项目
const PATH = "/api/v1/converge/migrate";
const ROLLBACK = `${PATH}/rollback`;
const STATE = { applying: "写库中", applied: "已迁", failed: "失败已回滚", rolled_back: "已回滚" };
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);

if (has("--help") || has("-h")) {
  console.log("用法: AIOA_SERVER=<服务端> AIOA_TOKEN=<主人令牌> node tools/converge-migrate.mjs [--apply | --rollback] [--json]\n默认 dry-run 只读; --apply 按当前计划写库 (失败自动回滚); --rollback 回滚最近一次可回滚的迁移");
  process.exit(0);
}
const server = (process.env.AIOA_SERVER ?? "").replace(/\/+$/, "");
const token = process.env.AIOA_TOKEN ?? "";
if (!server || !token) {
  console.error("缺少配置: 设置环境变量 AIOA_SERVER 与 AIOA_TOKEN (主人令牌)");
  process.exit(2);
}
if (has("--apply") && has("--rollback")) {
  console.error("--apply 与 --rollback 只能选一个");
  process.exit(2);
}

async function call(method, path, body) {
  const res = await fetch(server + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} 失败 (HTTP ${res.status}): ${data.error ?? ""}`);
  return data;
}

const runLine = (r) =>
  r.state === "applying" ? `写库中, 共 ${r.total} 步`
  : r.state === "applied" ? `已迁: 写库 ${r.applied}/${r.total} 步`
  : r.state === "failed" ? `第 ${r.applied + 1} 步失败 (${r.error ?? "未知原因"}), 已自动回滚 ${r.rolledBack} 步`
  : `已回滚 ${r.rolledBack} 步${r.error ? ` (回滚停在: ${r.error})` : ""}`;

function print(v) {
  console.log(v.line);
  for (const d of v.plan.byDomain) console.log(`  ${d.name} (${d.domain}) → 新项目 "${d.name}" · 原项目 ${d.project} · 群 ${d.chats} · 提醒 ${d.notifies} · 星标 ${d.stars}`);
  for (const s of v.plan.skipped) console.log(`  跳过 ${s.domain}: ${s.why}`);
  for (const r of v.runs) console.log(`记录 ${r.id} [${STATE[r.state] ?? r.state}] ${new Date(r.at).toISOString()} ${runLine(r)}${r.undoSteps ? ` · 可回滚 ${r.undoSteps} 步` : ""}`);
}

try {
  const v = await call("GET", PATH);
  if (has("--rollback")) {
    const r = (await call("POST", ROLLBACK)).run;
    console.log(has("--json") ? JSON.stringify(r) : `回滚: ${runLine(r)}`);
  } else if (has("--apply")) {
    if (!v.plan.steps.length) throw new Error("没有要迁的域");
    console.log(`按计划写库: ${v.line}`);
    const r = (await call("POST", PATH, { apply: true, steps: v.plan.steps.length })).run;
    console.log(has("--json") ? JSON.stringify(r) : runLine(r));
    if (r.state !== "applied") process.exitCode = 1;
    else console.log("要撤回: 同样的环境变量跑 node tools/converge-migrate.mjs --rollback");
  } else if (has("--json")) console.log(JSON.stringify(v));
  else print(v);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
