// 命令行换版本: 只装 GitHub release cli-v<版本> 里的 hxaioa.mjs, 按同一 release 的 SHA256SUMS 校验后原子替换自身 (#166)
// 版本由已装的核心 skill 钉死 (manifest.json 的 cli), 不追滚动的最新版
import { chmodSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { ApiError, VERSION } from "./http.mjs";
import { CLI_FILE, cliReleaseTag } from "./proto.mjs";
import { fetchVerified } from "./release.mjs";

const SOURCE_ENTRY = "main.mjs";
const VERSION_RE = /\bVERSION = "(\d+)\.(\d+)\.(\d+)"/;

const parse = (v) => (/^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? "") ?? []).slice(1).map(Number);
export const newer = (a, b) => {
  const x = parse(a);
  const y = parse(b);
  if (x.length !== 3 || y.length !== 3) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

/** 正在跑的单文件; 从源码 (src/main.mjs) 跑时返回空, 不能把源码换成打包文件。 */
export function selfPath() {
  if (process.env.HXAIOA_NO_SELF_UPDATE) return "";
  try {
    const p = realpathSync(process.argv[1] ?? "");
    return basename(p) === SOURCE_ENTRY ? "" : p;
  } catch {
    return "";
  }
}

/**
 * 把 target 换成 version 版 (只升不降)。返回换上的版本, 没换返回空串; 下载或校验失败抛错, 原文件不动。
 */
export async function selfInstall(version, target = selfPath(), { current = VERSION } = {}) {
  if (!target || !newer(version, current)) return "";
  const tag = cliReleaseTag(version);
  const { buf } = await fetchVerified(tag, CLI_FILE);
  const m = VERSION_RE.exec(buf.toString("utf8"));
  if (!m || m.slice(1).join(".") !== version) throw new ApiError(0, `${tag} 的 ${CLI_FILE} 版本不是 ${version}, 没有安装`);
  const mode = statSync(target).mode & 0o777;
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, buf, { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, target);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  return version;
}
