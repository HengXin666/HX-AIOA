import { MAPPING_LEVEL_LABEL, MAPPING_LEVELS, type MappingHit, type MappingLevel } from "./mapping";

// 群的生效仓库 (#845): 群资料自己填的 repo 优先, 没填用映射的 hxoa 工作区的 GitHub 远端 (群 > 域 > 项目); 服务端与两端只经这里算
export const REPO_SOURCES = ["group", "hxoa"] as const;
export type RepoSource = (typeof REPO_SOURCES)[number];
// ws: hxoa 工作区名; level: 映射挂在哪一层
export type RepoRef = { url: string; from: RepoSource; ws?: string; level?: MappingLevel };

const GITHUB_HOSTS = ["github.com", "www.github.com"];
const GITHUB_BASE = "https://github.com/";
const NAME_RE = /^[A-Za-z0-9_.-]+$/;
const URL_MAX = 512;

/** 远端地址 (https / ssh / scp 写法) 或 #749 的逻辑键 (github.com/o/n) 归一成 https://github.com/o/n; 不是 github.com 的仓库返回 null。 */
export function githubRepoUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || s.length > URL_MAX) return null;
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?[/:](.+)$/i.exec(s);
  if (!m || !GITHUB_HOSTS.includes(m[1]!.toLowerCase())) return null;
  const parts = m[2]!.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "").split("/").filter(Boolean);
  if (parts.length !== 2 || !parts.every((p) => NAME_RE.test(p) && p !== "." && p !== "..")) return null;
  return `${GITHUB_BASE}${parts[0]}/${parts[1]}`;
}

/** 切点 repo.inherit 的 hxoa 实现用: 映射里第一个有 GitHub 远端的绑定 (原始地址优先, 老绑定用逻辑键兜底); 没有为 null。 */
export function mappingRepo(hit: MappingHit | null): RepoRef | null {
  for (const b of hit?.mapping.binds ?? []) {
    const url = githubRepoUrl(b.remote ?? "") ?? githubRepoUrl(b.key ?? "");
    if (url) return { url, from: "hxoa", ws: b.name || b.ws, level: hit!.level };
  }
  return null;
}

/** 群的生效仓库: 群资料 repo (本群) > 继承的 repoInherit; 都没有为 null。 */
export function chatRepo(meta: { repo?: string; repoInherit?: RepoRef } | null | undefined): RepoRef | null {
  if (meta?.repo) return { url: meta.repo, from: "group" };
  return meta?.repoInherit ?? null;
}

/** 胶囊上的短名: GitHub 写 owner/name, 其余去掉协议与末尾斜杠。 */
export function repoLabel(url: string): string {
  const gh = githubRepoUrl(url);
  return gh ? gh.slice(GITHUB_BASE.length) : url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/+$/, "");
}

export const REPO_TEXT = {
  title: "Git 仓库",
  group: "本群设置",
  inherit: "继承",
  overrideHint: "填了就用这里的, 清空回到继承的仓库",
} as const;

/** 来源一句 (两端同): 本群设置 / 来自 hxoa 工作区 X (项目)。 */
export function repoSourceLine(r: RepoRef): string {
  if (r.from === "group") return REPO_TEXT.group;
  const at = r.level ? ` (${MAPPING_LEVEL_LABEL[r.level]})` : "";
  return `来自 hxoa 工作区${r.ws ? ` ${r.ws}` : ""}${at}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 读库与解帧用: 认不出为 null。 */
export function parseRepoRef(raw: unknown): RepoRef | null {
  if (!isObj(raw) || typeof raw.url !== "string" || !raw.url || raw.url.length > URL_MAX) return null;
  if (!(REPO_SOURCES as readonly unknown[]).includes(raw.from)) return null;
  const ws = typeof raw.ws === "string" && raw.ws ? { ws: raw.ws } : {};
  const level = (MAPPING_LEVELS as readonly unknown[]).includes(raw.level) ? { level: raw.level as MappingLevel } : {};
  return { url: raw.url, from: raw.from as RepoSource, ...ws, ...level };
}

/** 两次结果是否相同 (服务端变了才落库推帧)。 */
export const sameRepo = (a: RepoRef | null | undefined, b: RepoRef | null | undefined): boolean =>
  (a?.url ?? "") === (b?.url ?? "") && (a?.from ?? "") === (b?.from ?? "") && (a?.ws ?? "") === (b?.ws ?? "") && (a?.level ?? "") === (b?.level ?? "");
