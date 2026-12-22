// hxaioa ctx file (#1047): 把群里的图片与文件取到本地, 用外接令牌
// 接口见 protocol/src/v1/files.ts (服务端 server/src/files/api.ts):
//   GET /api/v1/ctx/file/{seq|文件 id}[?seq=]  回 { url, expires, name, mime, size }; url 是短时地址 (R2 带票据的相对路径, 或 Drive 的签名地址), 不带令牌
// 谁能取 (read 权限, 群读得到, 切点 agent.file.read) 由服务端定, 这里只照回包下载, 403 / 404 原样报出
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ApiError, USER_AGENT } from "./http.mjs";

// 来源 protocol/src/v1/ctx.ts PATH_CTX_FILE
export const PATH_CTX_FILE = "/api/v1/ctx/file";
const FILE_HANDLE = "file:";
const HINT = "用法: hxaioa ctx file <seq|文件 id> [-o 路径|目录] [--force] [--json]";
// 大文件下载慢, 只限连上与首字节; 字节流本身不设总时长
const CONNECT_TIMEOUT_MS = 60_000;
const TMP_SUFFIX = ".part";
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

/** 参数 -> 接口路径: 纯数字 (可带 #) 是消息 seq, file:<id> 或 f_xxx 是文件 id。 */
export function fileTarget(raw) {
  const s = String(raw ?? "").trim();
  if (!s) throw new ApiError(0, `缺少 seq 或文件 id\n${HINT}`);
  if (/^#?\d+$/.test(s)) {
    const n = Number(s.replace(/^#/, ""));
    if (n <= 0) throw new ApiError(0, "seq 要是正整数");
    return `${PATH_CTX_FILE}/${n}`;
  }
  return `${PATH_CTX_FILE}/${encodeURIComponent(s.startsWith(FILE_HANDLE) ? s.slice(FILE_HANDLE.length) : s)}`;
}

/** 存到哪: -o 是已有目录 (或以 / 结尾) 时放进去用原名, 是文件路径就用它; 不给放当前目录。 */
export function destOf(o, name, fallback) {
  const safe = basename(String(name ?? "").replace(/[\\/]/g, "_")).replace(/^\.+$/, "") || fallback;
  if (!o) return join(process.cwd(), safe);
  if (/[\\/]$/.test(o) || (existsSync(o) && statSync(o).isDirectory())) return join(o, safe);
  return o;
}

async function download(base, link, dest) {
  const url = new URL(link.url, `${base}/`);
  let res;
  try {
    res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS) });
  } catch (e) {
    throw new ApiError(0, `下载失败: ${e.message}`, { network: true });
  }
  if (!res.ok || !res.body) throw new ApiError(res.status, `下载失败: ${res.status} ${res.statusText} (地址有效期到 ${new Date(link.expires).toISOString()})`);
  const hash = createHash("sha256");
  let size = 0;
  const tmp = `${dest}${TMP_SUFFIX}`;
  const body = Readable.fromWeb(res.body);
  body.on("data", (c) => {
    hash.update(c);
    size += c.length;
  });
  try {
    await pipeline(body, createWriteStream(tmp));
  } catch (e) {
    rmSync(tmp, { force: true });
    throw new ApiError(0, `下载中断: ${e.message}`, { network: true });
  }
  if (Number.isInteger(link.size) && link.size !== size) {
    rmSync(tmp, { force: true });
    throw new ApiError(0, `下载不完整: 应为 ${link.size} 字节, 收到 ${size}`);
  }
  renameSync(tmp, dest);
  return { size, sha256: hash.digest("hex") };
}

/** hxaioa ctx file <seq|文件 id>: 换短时地址, 下载到本地 (不覆盖已有文件, --force 才覆盖), 打印保存的路径。 */
export async function file(call, cfg, v, [raw]) {
  const link = await call(cfg, "GET", fileTarget(raw));
  if (!link?.url) throw new ApiError(0, "服务端没给下载地址, 先升级服务端 (#1047)");
  const dest = destOf(v.output, link.name, `file-${String(raw).replace(/\W/g, "")}`);
  if (existsSync(dest) && !v.force) throw new ApiError(0, `${dest} 已存在, 换个 -o 或加 --force 覆盖`);
  const got = await download(cfg.server, link, dest);
  if (v.json) return out(JSON.stringify({ path: dest, name: link.name, mime: link.mime, size: got.size, sha256: got.sha256 }, null, 2));
  out(dest);
}

export const FILE_USAGE = `  hxaioa ctx file <seq|文件 id> [-o 路径|目录] [--force] [--json]
                                   取群里的图片与文件 (#1047): 读消息看到 [图片 ... file:<id>] 时用它; 默认存到当前目录用原名, 不覆盖已有文件 (--force 覆盖);
                                   打印保存的路径, --json 给 {path,name,mime,size,sha256}; 发图片与文件用 ctx send --file`;
