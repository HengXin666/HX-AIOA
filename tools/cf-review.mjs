#!/usr/bin/env node
// CF 额度评审草稿 (#767): CF GraphQL 取前一天 (UTC) 的用量做基线, 跑 cf-gate 的检测与风险标记, 打印 "## CF 额度评审" 草稿, 估算与结论留 "待填"
//   node tools/cf-review.mjs [--pr <N> | --base <ref>] [--day YYYY-MM-DD] [--reviewer <名字>] [--no-baseline]
// 令牌: 环境变量 CF_API_TOKEN (只读 Account Analytics 即可), 没有就用本机 wrangler login 的 OAuth; 账号: CF_ACCOUNT_ID, 没有就用 wrangler 记下的账号; 令牌不打印
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { detect, MARK, parseDiff, RULES } from "./cf-gate.mjs";

const CF = "https://api.cloudflare.com/client/v4";
const ROWS = 10000;
const TODO = "待填";
const NONE = "-";
const DAY_MS = 86400000;
const RETRIES = 3;
const AUTH_ERR = /Authentication error|Invalid access token|auth failures/i;
const RETRY_MS = 20000;
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WRANGLER_ACCOUNT = [
  ".wrangler/cache/wrangler-account.json",
  "node_modules/.cache/wrangler/wrangler-account.json",
  "server/.wrangler/cache/wrangler-account.json",
  "server/node_modules/.cache/wrangler/wrangler-account.json",
];
const WRANGLER_TOML = new URL("../server/wrangler.toml", import.meta.url);
const SCRIPT = /^name\s*=\s*"([^"]+)"/m.exec(existsSync(WRANGLER_TOML) ? readFileSync(WRANGLER_TOML, "utf8") : "")?.[1] ?? "hx-aioa";

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const fmt = (n) => (n === undefined ? NONE : n >= 100 ? Math.round(n).toLocaleString("en-US") : String(Math.round(n * 10) / 10));
const pct = (n, q) => (n === undefined ? NONE : `${((n / q) * 100).toFixed(n / q < 0.01 ? 2 : 1)}%`);

function diffText() {
  const pr = arg("--pr");
  if (pr) return sh("gh", ["pr", "diff", pr]);
  const base = arg("--base") ?? "origin/main";
  return sh("git", ["diff", "--no-color", sh("git", ["merge-base", base, "HEAD"]).trim()]);
}

/** 令牌: 环境变量优先, 其次 wrangler login 存的 OAuth (过期就请先跑一次 wrangler whoami 刷新)。 */
function cfToken() {
  if (process.env.CF_API_TOKEN) return process.env.CF_API_TOKEN;
  const home = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  const file = [
    join(home, ".wrangler/config/default.toml"),
    join(homedir(), ".wrangler/config/default.toml"),
    join(homedir(), "Library/Preferences/.wrangler/config/default.toml"),
  ].find(existsSync);
  if (!file) throw new Error("没有 CF_API_TOKEN, 本机也没有 wrangler login");
  const text = readFileSync(file, "utf8");
  const token = /oauth_token\s*=\s*"([^"]+)"/.exec(text)?.[1];
  const exp = /expiration_time\s*=\s*"([^"]+)"/.exec(text)?.[1];
  if (!token) throw new Error("wrangler 配置里没有 oauth_token, 先 wrangler login");
  if (exp && Date.parse(exp) < Date.now()) throw new Error("wrangler 登录已过期, 先跑 pnpm -C server exec wrangler whoami 刷新");
  return token;
}

async function cf(token, path, init = {}) {
  for (let i = 0; ; i++) {
    const res = await fetch(`${CF}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
    // GraphQL 限额是每用户 5 分钟 300 次, 和额度页共用; 撞上就等一会再试
    if (res.status === 429 && i < RETRIES) {
      await new Promise((r) => setTimeout(r, RETRY_MS));
      continue;
    }
    const body = await res.json();
    if (!res.ok || body.errors?.length) throw new Error(`${path}: ${body.errors?.[0]?.message ?? res.status}`);
    return body.result ?? body.data;
  }
}

/** 账号: 环境变量, 其次 wrangler 记下的账号 (本检出或主检出), 最后问 REST (wrangler 的 OAuth 多半读不了 /accounts)。 */
async function cfAccount(token) {
  const env = process.env.CF_ACCOUNT_ID ?? process.env.CLOUDFLARE_ACCOUNT_ID;
  if (env) return env;
  const roots = [ROOT];
  try {
    roots.push(join(sh("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim(), ".."));
  } catch {}
  for (const root of roots)
    for (const rel of WRANGLER_ACCOUNT) {
      const f = join(root, rel);
      if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8")).account.id;
    }
  const id = (await cf(token, "/accounts"))[0]?.id;
  if (!id) throw new Error("令牌看不到任何账号, 设 CF_ACCOUNT_ID");
  return id;
}

const DATASETS = {
  worker: ["workersInvocationsAdaptive", "datetime", "sum { requests } dimensions { scriptName }"],
  doReq: ["durableObjectsInvocationsAdaptiveGroups", "datetime", "sum { requests } dimensions { scriptName }"],
  doPeriodic: ["durableObjectsPeriodicGroups", "datetime", "sum { duration rowsRead rowsWritten } dimensions { namespaceId }"],
  d1: ["d1AnalyticsAdaptiveGroups", "date", "sum { rowsRead rowsWritten } dimensions { databaseId }"],
  kv: ["kvOperationsAdaptiveGroups", "date", "sum { requests } dimensions { actionType }"],
};

async function dataset(token, account, day, [set, by, fields]) {
  const range = by === "date" ? "{date: $d}" : "{datetime_geq: $s, datetime_lt: $e}";
  const query = `query($a: String!, $s: Time!, $e: Time!, $d: Date!) { viewer { accounts(filter: {accountTag: $a}) { ${set}(limit: ${ROWS}, filter: ${range}) { ${fields} } } } }`;
  const s = `${day}T00:00:00Z`;
  const variables = { a: account, s, e: new Date(Date.parse(s) + DAY_MS).toISOString(), d: day };
  const data = await cf(token, "/graphql", { method: "POST", body: JSON.stringify({ query, variables }) });
  return data.viewer.accounts[0][set];
}

const sum = (rows, k, pick = () => true) => rows.filter(pick).reduce((n, r) => n + (r.sum[k] ?? 0), 0);

/** 每项指标: 全账号与本 Worker 前一天的用量; 查不到的数据集记进 errors, 其余照常。 */
async function baseline(day) {
  const token = cfToken();
  const account = await cfAccount(token);
  const errors = [];
  const get = (k) => dataset(token, account, day, DATASETS[k]).catch((e) => void errors.push(`${DATASETS[k][0]}: ${e.message}`));
  const [worker, doReq, doPeriodic, d1, kv, ns] = await Promise.all([
    ...Object.keys(DATASETS).map(get),
    cf(token, `/accounts/${account}/workers/durable_objects/namespaces?per_page=100`).catch((e) => void errors.push(`DO 命名空间: ${e.message}`)),
  ]);
  const mine = new Set((ns ?? []).filter((n) => n.script === SCRIPT).map((n) => n.id));
  const byScript = (r) => r.dimensions.scriptName === SCRIPT;
  const byNs = (r) => mine.has(r.dimensions.namespaceId);
  const kvWrite = (r) => !/read|get/i.test(r.dimensions.actionType);
  const pair = (rows, k, pick) => (rows ? { all: sum(rows, k), mine: pick ? sum(rows, k, pick) : undefined } : {});
  const used = {
    workerRequests: pair(worker, "requests", byScript),
    doRequests: pair(doReq, "requests", byScript),
    doDuration: pair(doPeriodic, "duration", ns && byNs),
    doRowsRead: pair(doPeriodic, "rowsRead", ns && byNs),
    doRowsWritten: pair(doPeriodic, "rowsWritten", ns && byNs),
    d1RowsRead: pair(d1, "rowsRead"),
    d1RowsWritten: pair(d1, "rowsWritten"),
    kvReads: kv ? { all: sum(kv, "requests", (r) => !kvWrite(r)) } : {},
    kvWrites: kv ? { all: sum(kv, "requests", kvWrite) } : {},
  };
  return { used, errors };
}

function draft({ files, det, base, day }) {
  const reviewer = arg("--reviewer") ?? TODO;
  const rows = RULES.metrics.map((m) => {
    const u = base?.used[m.key] ?? {};
    return `| ${m.name} | ${fmt(u.all)} | ${fmt(u.mine)} | ${m.quota.toLocaleString("en-US")} | ${pct(u.all, m.quota)} | ${TODO} | ${TODO} |`;
  });
  const flags = det.flags.length
    ? det.flags.map((f) => `- \`${f.id}\` ${f.file}:${f.lines.join(",")} \`${f.text.replaceAll("`", "'")}\`: ${f.why}; 建议: ${f.fix}。处理: ${TODO}`)
    : ["无"];
  const source = base
    ? `${day} (UTC 全天), CF GraphQL ${Object.values(DATASETS)
        .map((d) => d[0])
        .join(" / ")}; "其中 ${SCRIPT}" 按脚本名与 DO 命名空间拆, D1 与 KV 不拆`
    : `没取基线 (${TODO})`;
  return [
    MARK,
    `评审人: ${reviewer}, 同会话: ${TODO} (是 / 否)`,
    `看了: diff ${files.length} 个文件, 基线 ${base ? day : TODO}`,
    "### 触发",
    ...(det.hits.length ? det.hits.map((h) => `- ${h.file}: ${h.why}`) : ["- 没碰 CF 计费面 (cf-gate 会跳过; 主动评审时照填)"]),
    "### 基线",
    source,
    ...(base?.errors.length ? [`查不到: ${base.errors.join("; ")}`] : []),
    ...(base?.errors.some((e) => AUTH_ERR.test(e)) ? [`(令牌不认: 重新 wrangler login, 或设 CF_API_TOKEN)`] : []),
    "### 估算",
    `| 指标 | 全账号 ${day} | 其中 ${SCRIPT} | 免费额度 / 天 | 现在占比 | 本 PR 每天增加 | 合入后占比 |`,
    "|---|---|---|---|---|---|---|",
    ...rows,
    "### 最费路径",
    `- ${TODO}: 哪条路径, 按什么乘 (每次唤醒 / 每个连接 / 每条消息 / 每次 cron / 每个在线端 × 频率), 一次多少, 一天多少次`,
    "### 缓解",
    `- ${TODO}: 怎么把最费路径压下来, 或为什么不用压`,
    "### 风险标记",
    ...flags,
    `结论: ${TODO} (通过 / 需改)`,
  ].join("\n");
}

const files = parseDiff(diffText());
const det = detect(files);
const day = arg("--day") ?? new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
let base = null;
if (!process.argv.includes("--no-baseline"))
  base = await baseline(day).catch((e) => {
    console.error(`基线没取到: ${e.message}`);
    return null;
  });
console.log(draft({ files, det, base, day }));
