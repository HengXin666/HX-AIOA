// 构建时从仓库与 GitHub 生成官网数据, 写到 site/.gen/content.json 与 site/.gen/docs.json; 运行时不请求任何接口, 重跑结果只随数据变
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REPO_SLUG, repoInfo, latestReleases, contributorsApi } from "./gen-gh.mjs";
import { contributors } from "./gen-people.mjs";
import { releases } from "./gen-releases.mjs";
import { genDocs } from "./gen-docs.mjs";
import { render } from "./md.mjs";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(SITE, "..");
const OUT = join(SITE, ".gen");
const REPO = `https://github.com/${REPO_SLUG}`;

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }).trim();
  } catch {
    return "";
  }
}

const count = (o) => (Array.isArray(o) ? o.length : o && typeof o === "object" ? Object.keys(o).length : 0);

function plugins() {
  const f = join(ROOT, "plugins", "index.json");
  if (!existsSync(f)) return [];
  const { plugins: list = [] } = JSON.parse(readFileSync(f, "utf8"));
  return list.map((p, order) => {
    const m = p.manifest ?? {};
    const c = m.contributes ?? {};
    const readmeFile = join(ROOT, "plugins", p.id, m.readme ?? "README.md");
    const readme = existsSync(readmeFile)
      ? render(readFileSync(readmeFile, "utf8"), {
          link: (h) => (/^https?:|^#/.test(h) ? h : `${REPO}/blob/main/plugins/${p.id}/${h}`),
          img: (u) => (/^https?:/.test(u) ? u : `https://raw.githubusercontent.com/${REPO_SLUG}/main/plugins/${p.id}/${u}`),
        }).html.replace(/^<h1[^>]*>[\s\S]*?<\/h1>\n?/, "")
      : "";
    return {
      id: p.id,
      order,
      name: p.name,
      summary: p.summary,
      version: p.version,
      author: p.author,
      icon: p.icon ?? "",
      tags: p.tags ?? [],
      category: p.category ?? m.category ?? [],
      clients: p.clients ?? m.clients ?? [],
      engines: p.engines ?? m.engines ?? {},
      permissions: m.permissions ?? [],
      server: !!m.server,
      agent: m.agent ? { name: m.agent.name, schedule: m.agent.schedule ?? "" } : null,
      actions: (c.actions ?? []).map((a) => ({ id: a.id, title: a.title, summary: a.summary ?? "" })),
      collections: count(c.collections),
      views: count(c.views),
      mounts: count(c.mounts),
      listens: m.listens ?? [],
      updated: git(["log", "-1", "--format=%cs", "--", `plugins/${p.id}`]) || null,
      readme,
      source: `${REPO}/tree/main/plugins/${p.id}`,
    };
  });
}

const tagDate = (tag) => (tag ? git(["log", "-1", "--format=%cs", tag]) : "");
const latestTag = (pattern) => git(["tag", "--sort=-creatordate", "--list", pattern]).split("\n").filter(Boolean)[0] ?? "";
const fromTag = (tag) => (tag ? { tag, name: tag, date: tagDate(tag) || null, url: `${REPO}/releases/tag/${tag}`, assets: [] } : null);

const [repo, rel, ghPeople] = await Promise.all([repoInfo(), latestReleases(), contributorsApi()]);
const notes = releases(ROOT, git);
const wall = contributors(git, ghPeople);
const latest = notes.list[0];
const content = {
  builtAt: new Date().toISOString(),
  commit: git(["rev-parse", "--short", "HEAD"]) || process.env.GITHUB_SHA?.slice(0, 7) || "本地",
  repo: { slug: REPO_SLUG, url: REPO, ...repo },
  versions: {
    android: rel?.android ?? fromTag(latestTag("android-*")),
    cli: rel?.cli ?? fromTag(latestTag("cli-v*")),
    web: latest ? { version: latest.version, date: latest.date } : null,
  },
  releasesSource: notes.source,
  areas: notes.areas,
  releases: notes.list,
  plugins: plugins(),
  contributors: wall.list,
  contributorsHidden: wall.hidden,
  contributorsSource: wall.source,
};
const docs = genDocs(ROOT, git);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "content.json"), JSON.stringify(content, null, 2));
writeFileSync(join(OUT, "docs.json"), JSON.stringify(docs));
const v = content.versions;
console.log(`gen:content 插件 ${content.plugins.length}, 更新 ${content.releases.length} 版 (${content.releasesSource}), 贡献者 ${content.contributors.length} (${wall.source}), 文档 ${docs.docs.length}, 安卓 ${v.android?.tag ?? "无"}, 命令行 ${v.cli?.tag ?? "无"}, star ${repo.stars ?? "无"}`);
