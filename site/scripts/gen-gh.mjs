// 构建时读 GitHub: 有 GITHUB_TOKEN 带上 (CI), 没有就匿名试一次; 任何失败返回 null, 页面按 "没有这项" 处理, 不编数字
export const REPO_SLUG = "HengXin666/HX-AIOA";
const API = "https://api.github.com";
const TIMEOUT_MS = 20000;

export async function gh(path) {
  if (process.env.SITE_OFFLINE === "1") return null;
  const headers = { "user-agent": "hx-aioa-site", accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  try {
    const r = await fetch(`${API}${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) {
      console.error(`GitHub ${path}: ${r.status}`);
      return null;
    }
    return await r.json();
  } catch (e) {
    console.error(`GitHub ${path}: ${e.message}`);
    return null;
  }
}

export async function repoInfo() {
  const r = await gh(`/repos/${REPO_SLUG}`);
  if (!r) return { stars: null, forks: null, discussions: null, license: null, openIssues: null };
  return { stars: r.stargazers_count, forks: r.forks_count, discussions: !!r.has_discussions, license: r.license?.spdx_id ?? null, openIssues: r.open_issues_count };
}

const asset = (a) => ({ name: a.name, size: a.size, url: a.browser_download_url });

// 最新的安卓与命令行发布 (发布页按建立时间新到旧)
export async function latestReleases() {
  const list = await gh(`/repos/${REPO_SLUG}/releases?per_page=100`);
  if (!Array.isArray(list)) return null;
  const pick = (prefix) => {
    const r = list.find((x) => x.tag_name.startsWith(prefix) && !x.draft);
    return r ? { tag: r.tag_name, name: r.name || r.tag_name, date: (r.published_at || r.created_at || "").slice(0, 10), url: r.html_url, assets: r.assets.map(asset) } : null;
  };
  return { android: pick("android-"), cli: pick("cli-v") };
}

export async function contributorsApi() {
  const list = await gh(`/repos/${REPO_SLUG}/contributors?per_page=100`);
  return Array.isArray(list) ? list.filter((u) => u.type === "User").map((u) => ({ login: u.login, id: u.id, commits: u.contributions })) : [];
}
