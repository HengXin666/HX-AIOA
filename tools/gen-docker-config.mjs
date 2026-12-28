#!/usr/bin/env node
// 自托管 (#1480): 由 server/wrangler.toml 转出 workerd 读的 server/wrangler.docker.json, 密钥名取 server/src/env.ts
// 用法: node tools/gen-docker-config.mjs          写出
//       node tools/gen-docker-config.mjs --check  核对生成物与 .env.example 是否最新 (CI)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOML = join(ROOT, "server/wrangler.toml");
const ENV_TS = join(ROOT, "server/src/env.ts");
const OUT = join(ROOT, "server/wrangler.docker.json");
const ENV_EXAMPLE = join(ROOT, ".env.example");

// workerd 不认或只在 CF 上有意义的键: Service Binding (网盘), 版本元数据, 域名路由, 发信绑定 (CF 邮件路由)
const DROP_KEYS = ["services", "version_metadata", "routes", "send_email"];
// 依赖 CF 服务的变量: Drive 只能经 Service Binding, 额度页与邮件转发地址读 CF 账号; 本地测试用的插件市场地址
const DROP_VARS = new Set(["CFD_ORIGIN", "CFD_TOKEN", "CFD_DRIVE_TOKEN", "CF_API_TOKEN", "CF_ACCOUNT_ID", "CF_MAIL_TOKEN", "MAIL_FROM", "PLUGIN_MARKET"]);
export const TARGET_VAR = "DEPLOY_TARGET";

const value = (s) => {
  s = s.trim();
  if (s.startsWith('"')) return JSON.parse(s);
  if (s.startsWith("[")) return JSON.parse(s.replace(/,\s*\]$/, "]"));
  if (s === "true" || s === "false") return s === "true";
  return Number(s);
};

/** wrangler.toml 用到的子集: 表, 表数组, 字符串 / 数字 / 布尔 / 单行字符串数组。 */
export function parseToml(text) {
  const root = {};
  let cur = root;
  const at = (path, arr) => {
    let o = root;
    path.slice(0, -1).forEach((k) => (o = Array.isArray(o[k]) ? o[k].at(-1) : (o[k] ??= {})));
    const k = path.at(-1);
    if (!arr) return (o[k] ??= {});
    (o[k] ??= []).push({});
    return o[k].at(-1);
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s*#.*$/, "").trim();
    if (!line) continue;
    const t = /^(\[\[?)([^\]]+)\]\]?$/.exec(line);
    if (t) cur = at(t[2].trim().split("."), t[1] === "[[");
    else {
      const m = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line);
      if (!m) throw new Error(`wrangler.toml 无法解析: ${raw}`);
      cur[m[1]] = value(m[2]);
    }
  }
  return root;
}

/** env.ts 里的字符串变量 (密钥与开关), 去掉 toml 的 vars 与 CF 专属的。 */
export function secretNames(envTs, vars) {
  const names = [...envTs.matchAll(/^\s+([A-Z][A-Z0-9_]+)\??: string;/gm)].map((m) => m[1]);
  return names.filter((n) => !(n in vars) && n !== TARGET_VAR && !DROP_VARS.has(n));
}

export function dockerConfig(toml, envTs) {
  const cf = parseToml(toml);
  const out = { ...cf, main: "worker/index.js", no_bundle: true };
  for (const k of DROP_KEYS) delete out[k];
  out.d1_databases = (cf.d1_databases ?? []).map((d) => ({ binding: d.binding, database_name: d.binding, database_id: d.binding }));
  const vars = Object.fromEntries(Object.entries(cf.vars ?? {}).filter(([k]) => !DROP_VARS.has(k)));
  out.vars = { ...vars, [TARGET_VAR]: "docker" };
  out.secrets = { required: secretNames(envTs, cf.vars ?? {}) };
  return `${JSON.stringify(out, null, 2)}\n`;
}

const exampleKeys = (text) => [...text.matchAll(/^([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]).sort();

function main() {
  const want = dockerConfig(readFileSync(TOML, "utf8"), readFileSync(ENV_TS, "utf8"));
  if (!process.argv.includes("--check")) {
    writeFileSync(OUT, want);
    console.log("已写出 server/wrangler.docker.json");
    return;
  }
  const errs = [];
  let have = "";
  try {
    have = readFileSync(OUT, "utf8");
  } catch {}
  if (have !== want) errs.push("server/wrangler.docker.json 与 wrangler.toml / env.ts 不一致, 运行 node tools/gen-docker-config.mjs");
  const required = JSON.parse(want).secrets.required.slice().sort();
  const listed = exampleKeys(readFileSync(ENV_EXAMPLE, "utf8"));
  const miss = required.filter((k) => !listed.includes(k));
  const extra = listed.filter((k) => !required.includes(k));
  if (miss.length) errs.push(`.env.example 缺: ${miss.join(", ")} (workerd 缺一项就不启动)`);
  if (extra.length) errs.push(`.env.example 多了没声明的: ${extra.join(", ")} (workerd 不会读)`);
  for (const e of errs) console.error(e);
  if (errs.length) process.exit(1);
  console.log(`自托管配置一致, 密钥 ${required.length} 项`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
