// 构建时从仓库生成二级页数据 (插件清单, 更新日志, 贡献墙), 写到 site/.gen/content.json; 运行时不请求任何接口
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(SITE, "..");
const OUT = join(SITE, ".gen", "content.json");
const CHANGELOG_MAX = 60;
const COMMIT_RE = /^(feat|fix|perf|refactor)(\(([^)]+)\))?!?:\s*(.+?)(?:\s*\(#(\d+)\))?$/;

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function plugins() {
  const f = join(ROOT, "plugins", "index.json");
  if (!existsSync(f)) return [];
  const { plugins: list = [] } = JSON.parse(readFileSync(f, "utf8"));
  return list.map((p) => ({
    id: p.id,
    name: p.name,
    summary: p.summary,
    version: p.version,
    author: p.author,
    tags: p.tags ?? [],
    category: p.manifest?.category ?? [],
    clients: p.manifest?.clients ?? [],
  }));
}

function changelog() {
  const out = git(["log", "--first-parent", "HEAD", "-n", "400", "--format=%h%x09%cs%x09%s"]);
  const items = [];
  for (const line of out.split("\n")) {
    const [hash, date, subject] = line.split("\t");
    const m = subject && COMMIT_RE.exec(subject);
    if (!m) continue;
    items.push({ hash, date, type: m[1], scope: m[3] ?? "", text: m[4], pr: m[5] ? Number(m[5]) : null });
    if (items.length >= CHANGELOG_MAX) break;
  }
  return items;
}

function contributors() {
  const out = git(["shortlog", "-sne", "HEAD"]);
  const seen = new Map();
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(.+?)\s+<([^>]*)>$/.exec(line);
    if (!m) continue;
    const name = m[2];
    const isAgent = /bot|agent|\[bot\]|claude|codex|hark|hxoa/i.test(`${name} ${m[3]}`);
    const prev = seen.get(name);
    seen.set(name, { name, commits: Number(m[1]) + (prev?.commits ?? 0), agent: isAgent || prev?.agent || false });
  }
  return [...seen.values()].sort((a, b) => b.commits - a.commits).slice(0, 48);
}

function releases() {
  return git(["tag", "--sort=-creatordate", "--list", "cli-v*"]).split("\n").filter(Boolean).slice(0, 1);
}

const content = {
  builtAt: new Date().toISOString(),
  commit: git(["rev-parse", "--short", "HEAD"]) || process.env.GITHUB_SHA?.slice(0, 7) || "本地",
  latestCli: releases()[0] ?? "",
  plugins: plugins(),
  changelog: changelog(),
  contributors: contributors(),
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(content, null, 2));
console.log(`gen:content 插件 ${content.plugins.length}, 更新 ${content.changelog.length}, 贡献者 ${content.contributors.length}, ${content.commit}`);
