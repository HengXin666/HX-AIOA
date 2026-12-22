// 失败换出口换账号 (#998 片4): 命令失败按 网络 / 额度 / 其他 分类; 网络换下一个出口 (代理) 重跑, 额度换下一个 ctx 账号重跑, 用尽给确定的退出码与下一步
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { failCause } from "./ctx-failover.mjs";
import { ApiError } from "./http.mjs";

export const EXIT_NETWORK = 6;
export const EXIT_QUOTA = 7;
export const KINDS = { network: "网络", quota: "额度", other: "其他" };
const DIRECT = "direct";
// 重跑时带给子进程的进度: 下一个出口的序号, 试过的账号
const ENV_PROXY_AT = "HXAIOA_ROUTE_PROXY";
const ENV_TRIED = "HXAIOA_ROUTE_TRIED";
// 同一次调用的去重键 (ctx send 等): 重跑沿用, 服务端按 cid 去重, 不会发两次
export const ENV_CID = "HXAIOA_CID";
const STATUS_PAYMENT = 402;
const STATUS_CONFLICT = 409;
const STATUS_TOO_MANY = 429;
const STATUS_SERVER = 500;

const listOf = (s) => String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/** 分类: 连不上 / 超时 / 5xx 是 network; 429 / 402 / 报错像额度用完是 quota (409 是对方 Agent 忙或没额度, 不算本账号); 其余 other。 */
export function kindOf(e) {
  if (!(e instanceof ApiError)) return "other";
  if (e.status === STATUS_TOO_MANY || e.status === STATUS_PAYMENT) return "quota";
  const c = failCause(e);
  if (c === "network" || c === "502" || e.status >= STATUS_SERVER) return "network";
  if (c === "quota" && e.status !== STATUS_CONFLICT) return "quota";
  return "other";
}

/** 代理地址里的用户名密码不打印。 */
export function mask(url) {
  try {
    const u = new URL(url);
    if (u.username || u.password) u.username = u.password = "***";
    return u.toString().replace(/\/$/, "");
  } catch {
    return url;
  }
}

const proxyEnv = (to) =>
  to === DIRECT
    ? { HTTPS_PROXY: "", HTTP_PROXY: "", https_proxy: "", http_proxy: "" }
    : { NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: to, HTTP_PROXY: to, https_proxy: to, http_proxy: to };

/**
 * 下一步: { kind, action, to?, env?, hint }。action:
 * switch_ip 换出口重跑, switch_account 换账号重跑, set_proxy 没配出口, add_account 没有可换的账号, none 其他错误不换。
 * 出口 --proxy a,b (或 HXAIOA_PROXY), direct 表示直连; 当前出口失败后依次换。账号 --profiles a,b (或 HXAIOA_CTX_PROFILES), 只对 ctx 命令。
 */
export function nextRoute(e, v, cmd, env = process.env) {
  const kind = kindOf(e);
  if (kind === "network") {
    const proxies = listOf(v.proxy ?? env.HXAIOA_PROXY);
    const at = Number(env[ENV_PROXY_AT] ?? 0);
    if (at < proxies.length) return { kind, action: "switch_ip", to: proxies[at], env: { ...proxyEnv(proxies[at]), [ENV_PROXY_AT]: String(at + 1) } };
    return { kind, action: "set_proxy", hint: proxies.length ? `${proxies.length} 个出口都试过了, 换别的出口: --proxy <代理地址>[,...]` : "换出口重试: --proxy <代理地址>[,...] 或 HXAIOA_PROXY" };
  }
  if (kind === "quota") {
    if (cmd !== "ctx") return { kind, action: "add_account", hint: "换有额度的密钥: hxaioa login <服务地址> <密钥>" };
    const cur = v.profile || env.HXAIOA_CTX_PROFILE || "default";
    const tried = new Set([...listOf(env[ENV_TRIED]), cur]);
    const to = listOf(v.profiles ?? env.HXAIOA_CTX_PROFILES).find((p) => !tried.has(p));
    if (to) return { kind, action: "switch_account", to, env: { HXAIOA_CTX_PROFILE: to, [ENV_TRIED]: [...tried].join(",") } };
    return { kind, action: "add_account", hint: "换有额度的账号: --profiles <配置名>[,...] 或 HXAIOA_CTX_PROFILES (先 hxaioa ctx login ... --profile <名>)" };
  }
  return { kind, action: "none" };
}

/** 去掉 argv 里的 --profile (换账号时由环境变量定)。 */
export function dropProfile(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--profile") i++;
    else if (!argv[i].startsWith("--profile=")) out.push(argv[i]);
  }
  return out;
}

/** 配了出口或账号时, 本次调用先定一个 cid, 重跑沿用。 */
export function pinCid(v, env = process.env) {
  if (env[ENV_CID] || !(listOf(v.proxy ?? env.HXAIOA_PROXY).length || listOf(v.profiles ?? env.HXAIOA_CTX_PROFILES).length)) return;
  env[ENV_CID] = randomUUID();
}

/**
 * 命令失败后: 能换就用新出口 / 账号把本命令原样重跑一次 (子进程自己再按同一规则往下换), 返回它的退出码;
 * 不能换就在 stderr 写分类与下一步, --json 时 stdout 再给一行 {ok:false, kind, action, error, hint}, 返回退出码。
 */
export function reroute(e, v, cmd, { argv = process.argv.slice(1), env = process.env, err = (s) => process.stderr.write(s), out = (s) => process.stdout.write(s), spawn = spawnSync } = {}) {
  const r = nextRoute(e, v, cmd, env);
  const usesStdin = argv.slice(1).includes("-");
  if (r.env && !usesStdin) {
    const what = r.action === "switch_ip" ? `换出口 ${mask(r.to)}` : `换账号 ${r.to}`;
    err(`${KINDS[r.kind]}失败 (${e.message}), ${what} 重跑\n`);
    const args = r.action === "switch_account" ? dropProfile(argv) : argv;
    const child = spawn(process.execPath, ["--disable-warning=UNDICI-EHPA", ...args], { stdio: "inherit", env: { ...env, ...r.env } });
    return child.status ?? 1;
  }
  const hint = usesStdin && r.env ? "正文来自标准输入, 不自动重跑; 把正文写进参数再跑" : r.hint;
  err(`${e.message}\n${r.kind === "other" ? "" : `失败分类: ${KINDS[r.kind]}${hint ? `; 下一步: ${hint}` : ""}\n`}`);
  if (v.json) out(`${JSON.stringify({ ok: false, kind: r.kind, action: r.action, error: e.message, ...(hint ? { hint } : {}) })}\n`);
  return r.kind === "network" ? EXIT_NETWORK : r.kind === "quota" ? EXIT_QUOTA : 1;
}
