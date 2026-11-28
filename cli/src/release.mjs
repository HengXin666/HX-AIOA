// 官方 release 与第三方 skill 的下载 (#166): 官方的只从 GitHub release 拿, 并按同一 release 的 SHA256SUMS 校验;
// 第三方插件 skill 只认 GitHub 仓库, 先把分支解析成提交再按提交下载 (没有官方校验和, 如实说明)
import { createHash } from "node:crypto";
import { ApiError, fetchBytes, fetchText } from "./http.mjs";
import { GITHUB_API, GITHUB_BASE, SKILL_GIT_BASE, SKILL_REPO, SUMS_FILE, skillBundleName, skillReleaseTag } from "./proto.mjs";

const MANIFEST = "manifest.json";
const SHA_RE = /^[0-9a-f]{40}$/;
const SHORT = 12;
const SAFE_FILE = /^(?!.*\.\.)[\w.-]+(\/[\w.-]+)*$/;
const RAW_RE = /^https:\/\/raw\.githubusercontent\.com\/([\w.-]+\/[\w.-]+)\/([\w.-]+)(?:\/(.*?))?\/*$/;

// 这三个前缀只能由本机环境变量换掉 (测试与镜像用), 服务端与群消息改不了
const prefix = (env, def) => (process.env[env] || def).replace(/\/+$/, "");
const gh = () => prefix("HXAIOA_GITHUB_BASE", GITHUB_BASE);
const ghApi = () => prefix("HXAIOA_GITHUB_API", GITHUB_API);
const raw = () => prefix("HXAIOA_GIT_BASE", SKILL_GIT_BASE);

export const releaseUrl = (tag, name) => `${gh()}/${SKILL_REPO}/releases/download/${tag}/${name}`;
export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
export const short = (sha) => sha.slice(0, SHORT);

/** SHA256SUMS 的内容 -> 文件名到哈希; 认 "<哈希>  名字" 与 "<哈希> *名字"。 */
export function parseSums(text) {
  const out = new Map();
  for (const line of text.split("\n")) {
    const m = /^([0-9a-fA-F]{64}) [ *](\S+)$/.exec(line.trim());
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

/** 下载官方 release 里的一个文件并校验; 对不上抛错, 什么都不写。返回 { buf, sha }。 */
export async function fetchVerified(tag, name) {
  const sums = parseSums(await fetchText(releaseUrl(tag, SUMS_FILE)));
  const want = sums.get(name);
  if (!want) throw new ApiError(0, `${tag} 的 ${SUMS_FILE} 里没有 ${name}, 没有安装`);
  const buf = await fetchBytes(releaseUrl(tag, name));
  const got = sha256(buf);
  if (got !== want) throw new ApiError(0, `${tag}/${name} 的 sha256 对不上 (应为 ${short(want)}, 实际 ${short(got)}), 没有安装`);
  return { buf, sha: got };
}

/** skill 包 { name, version, files: { 路径: 内容 } } 的形状与路径安全检查。 */
export function checkBundle(b, id, version, label) {
  if (!b || b.name !== id || b.version !== version || !b.files || typeof b.files !== "object") throw new ApiError(0, `${label} 的内容不对 (应为 ${id}@${version})`);
  const files = Object.entries(b.files);
  if (!files.length) throw new ApiError(0, `${label} 里没有文件`);
  for (const [f, text] of files) {
    if (!SAFE_FILE.test(f) || f === MANIFEST) throw new ApiError(0, `${label} 里有不安全的路径: ${f}`);
    if (typeof text !== "string") throw new ApiError(0, `${label} 的 ${f} 不是文本`);
  }
  return b;
}

/** 官方仓库的 raw 地址 (核心 skill 与官方插件) 走 release, 别的算第三方。 */
export const isOfficial = (url) => url.startsWith(`${SKILL_GIT_BASE}/${SKILL_REPO}/`);

/** raw 地址 -> { repo, ref, dir }; 不是 GitHub 的返回 null。 */
export function githubSource(url) {
  const m = RAW_RE.exec(url ?? "");
  return m ? { repo: m[1], ref: m[2], dir: m[3] ?? "" } : null;
}

/** 官方 skill: release skill-<id>-v<版本> 里的 <id>.skill.json。 */
export async function officialSkill(id, version) {
  const tag = skillReleaseTag(id, version);
  const { buf, sha } = await fetchVerified(tag, skillBundleName(id));
  let b;
  try {
    b = JSON.parse(buf.toString("utf8"));
  } catch {
    throw new ApiError(0, `${tag} 的包不是 JSON`);
  }
  return { bundle: checkBundle(b, id, version, tag), from: `GitHub release ${tag}, sha256 ${short(sha)} 已校验` };
}

export async function resolveCommit(repo, ref) {
  if (SHA_RE.test(ref)) return ref;
  const sha = (await fetchText(`${ghApi()}/repos/${repo}/commits/${ref}`, { Accept: "application/vnd.github.sha" })).trim();
  if (!SHA_RE.test(sha)) throw new ApiError(0, `${repo} 的 ${ref} 解析不出提交`);
  return sha;
}

/** 第三方插件 skill: 分支解析成提交, 按提交下载 manifest 列的文件。 */
export async function thirdPartySkill(src) {
  const g = githubSource(src.url);
  if (!g) throw new ApiError(0, `${src.id} 的 skill 不在 GitHub 仓库里 (${src.url}), 不安装`);
  const commit = await resolveCommit(g.repo, g.ref);
  const base = [raw(), g.repo, commit, g.dir].filter(Boolean).join("/");
  let m;
  try {
    m = JSON.parse(await fetchText(`${base}/${MANIFEST}`));
  } catch (e) {
    throw new ApiError(0, `${src.id} 的 ${MANIFEST} 读不了: ${e.message}`);
  }
  if (!Array.isArray(m?.files) || !m.files.length) throw new ApiError(0, `${src.id} 的 ${MANIFEST} 不对`);
  const files = {};
  for (const f of m.files) {
    if (typeof f !== "string" || !SAFE_FILE.test(f)) throw new ApiError(0, `${src.id} 的清单里有不安全的路径: ${f}`);
    files[f] = await fetchText(`${base}/${f}`);
  }
  const bundle = checkBundle({ ...m, files }, m.name, m.version, `${src.id} (${g.repo})`);
  if (bundle.name !== src.id) throw new ApiError(0, `${src.id} 的 ${MANIFEST} 名字是 ${bundle.name}`);
  return { bundle, from: `第三方 ${g.repo}@${commit.slice(0, 7)}, 没有官方校验和` };
}

/** 简报里一个 skill 来源的说明: 官方的不写, 第三方写 "来自 owner/repo 分支"。 */
export function sourceLabel(src) {
  if (!src?.url || isOfficial(src.url)) return "";
  const g = githubSource(src.url);
  return g ? `来自 ${g.repo} 分支 ${g.ref}` : `来自 ${src.url}`;
}
