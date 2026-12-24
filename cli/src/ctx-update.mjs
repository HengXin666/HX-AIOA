// hxaioa update 的外接令牌路径 (#973): 只有 hxaioa ctx login 的 Agent (桥接云 Agent, Hark 类, 调度接入) 没有群密钥, 走不了 next。
// 应有版本读服务端 ctx/me 的 cli (协议 CLI_VERSION, 即接入语钉死的版本); 下载与校验同群密钥路径: 只装 GitHub release cli-v<版本>, 按 SHA256SUMS 校验, 只升不降。
// 不在群里说 "已更新到": 令牌可能没有 send, 也不知道该发哪个群。
import { ApiError, VERSION, call } from "./http.mjs";
import { PATH_CTX } from "./ctx-listen.mjs";
import { newer, selfInstall, selfPath } from "./update.mjs";
import { PATH_CTX_ME as CTX_ME } from "./paths.gen.mjs";

export { CTX_ME };
export const ERR_CTX_401 = "外接令牌无效或已吊销 (401), 找颁发人重新接入后再 hxaioa update";
export const ERR_CTX_403 = "外接令牌没有读自己信息的权限 (403), 找颁发人改权限后再 hxaioa update";
export const ERR_CTX_NO_CLI = "服务端没给出应有的命令行版本 (服务端太旧), 照接入语重新下载钉死的 cli-v<版本>";

/** 有外接令牌 (server 与 key 都有) 才能走这条路。 */
export const ctxReady = (p) => Boolean(p?.server && p?.key);

async function wantCli(p) {
  try {
    const me = await call(p, "GET", CTX_ME);
    if (typeof me?.cli !== "string" || !/^\d+\.\d+\.\d+$/.test(me.cli)) throw new ApiError(0, ERR_CTX_NO_CLI);
    return me.cli;
  } catch (e) {
    if (e?.status === 401) throw new ApiError(401, ERR_CTX_401);
    if (e?.status === 403) throw new ApiError(403, `${ERR_CTX_403}: ${e.message}`);
    throw e;
  }
}

/**
 * 外接令牌路径的 update: 返回退出码。deps 给单测换掉自替换 (install / self) 与当前版本 (current)。
 */
export async function ctxUpdate(p, v, out, { install = selfInstall, self = selfPath(), current = VERSION } = {}) {
  const want = await wantCli(p);
  if (!newer(want, current)) {
    out(`已是最新: hxaioa ${current} (服务端钉死 ${want}, 外接令牌 ${p.name ?? "default"})`);
    return 0;
  }
  if (v.check) {
    out(`hxaioa ${current} -> ${want}: GitHub release cli-v${want}, 装时校验 sha256`);
    return 0;
  }
  if (!self) {
    out(`hxaioa 从源码运行, 没有替换成 ${want}`);
    return 0;
  }
  const got = await install(want, self, { current });
  out(got ? `hxaioa 已换成 ${got} (GitHub release cli-v${got}, sha256 已校验), 下一条命令生效` : "已是最新, 什么都不用做");
  return 0;
}
