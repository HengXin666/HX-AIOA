// hxaioa direct 的凭证: 环境变量 HXAIOA_BOTARK_BASE / HXAIOA_BOTARK_KEY 优先, 其次 direct.json (目录 700, 文件 600)
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { dataDir, readJson, writeJson } from "./config.mjs";

export const DIRECT_FILE = join(dataDir, "direct.json");
export const CACHE_FILE = join(dataDir, "direct-cache.json");
export const ENV_BASE = "HXAIOA_BOTARK_BASE";
export const ENV_KEY = "HXAIOA_BOTARK_KEY";
export const EXIT_FAIL = 1;
export const EXIT_TIMEOUT = 2;
const MASK = "***";
const SHOW_TAIL = 4;

export const SETUP_HINT = `没配 BotArk 直连: 设环境变量 ${ENV_KEY} 与 ${ENV_BASE}, 或运行 echo <密钥> | hxaioa direct login <网关地址>。直连命令不会改走 CF`;

export class DirectError extends Error {
  constructor(message, { status = 0, code = "", exit = EXIT_FAIL } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.exit = exit;
  }
}

export const trimBase = (s) => String(s ?? "").trim().replace(/\/+$/, "");

/** 按字段取: 环境变量有就用环境变量, 没有用 direct.json。 */
export function loadCreds(env = process.env) {
  const f = readJson(DIRECT_FILE);
  return { base: trimBase(env[ENV_BASE] || f.base), key: String(env[ENV_KEY] || f.key || "").trim() };
}

export const ERR_BASE = "网关地址要 https (本机调试可用 http://localhost 或 http://127.0.0.1), 不带账号, 参数或锚点; 明文 http 会把管理密钥送出去";

/** 同服务端 parseCloudAgentGateway: 只收 https, 本机调试放行 http。 */
export function baseOk(base) {
  let u;
  try {
    u = new URL(base);
  } catch {
    return false;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  return (u.protocol === "https:" || (local && u.protocol === "http:")) && !u.username && !u.password && !u.search && !u.hash;
}

/** 没配齐就抛配置指引, 调用方一个请求都不发。 */
export function needCreds() {
  const c = loadCreds();
  if (!c.base || !c.key) throw new DirectError(SETUP_HINT);
  if (!baseOk(c.base)) throw new DirectError(ERR_BASE);
  return c;
}

export const saveCreds = (base, key) => writeJson(DIRECT_FILE, { base, key });

/** 删 direct.json 与缓存, 返回删掉的路径。 */
export function dropCreds() {
  const gone = [DIRECT_FILE, CACHE_FILE].filter((p) => existsSync(p));
  for (const p of gone) rmSync(p, { force: true });
  return gone;
}

/** 报错文字里出现密钥就换成 ***。 */
export const scrub = (text, key) => (key ? String(text).split(key).join(MASK) : String(text));

export const maskKey = (key) => (key ? `${MASK}${key.length > SHOW_TAIL * 2 ? key.slice(-SHOW_TAIL) : ""}` : "");
