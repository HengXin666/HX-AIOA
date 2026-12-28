// 构建时从仓库生成二级页数据 (插件清单, 更新日志, 贡献墙, 最新版本), 写到 site/.gen/content.json; 运行时不请求任何接口
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BRANDS } from "../src/icons.gen.mjs";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(SITE, "..");
const OUT = join(SITE, ".gen", "content.json");
const CHANGELOG_MAX = 60;
const REPO_SLUG = "HengXin666/HX-AIOA";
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
    icon: p.icon ?? "",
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

// 贡献者 (#2220): noreply 邮箱带 GitHub id, 同 id / 同名 / 同邮箱并成一人用 GitHub 头像; 名字认得出 Agent 品牌的按品牌并成一个 (邮箱可能和别的 Agent 共用, 不按邮箱并)
const NOREPLY_RE = /^(\d+)\+([^@]+)@users\.noreply\.github\.com$/i;
const brandOf = (name) => {
  const n = name.toLowerCase();
  const hit = Object.entries(BRANDS).find(([k, b]) => new RegExp(`(^|[^a-z])(${k}|${b.title.toLowerCase().replace(/[^a-z0-9 ]/g, "")})([^a-z]|$)`).test(n));
  return hit?.[0] ?? null;
};

async function ghContributors() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return [];
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO_SLUG}/contributors?per_page=100`, { headers: { authorization: `Bearer ${token}`, "user-agent": "hx-aioa-site" } });
    return r.ok ? (await r.json()).filter((u) => u.type === "User").map((u) => ({ login: u.login, id: u.id, commits: u.contributions })) : [];
  } catch {
    return [];
  }
}

function contributors(gh) {
  const rows = [];
  for (const line of git(["shortlog", "-sne", "HEAD"]).split("\n")) {
    const m = /^\s*(\d+)\s+(.+?)\s+<([^>]*)>$/.exec(line);
    if (m) rows.push({ commits: Number(m[1]), name: m[2], email: m[3] });
  }
  const parent = new Map();
  const find = (k) => {
    if (!parent.has(k)) parent.set(k, k);
    const p = parent.get(k);
    return p === k ? k : find(p);
  };
  const join = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const login = new Map(gh.map((u) => [u.id, u.login]));
  for (const u of gh) join(`n:${u.login.toLowerCase()}`, `id:${u.id}`);
  const agents = new Map();
  const humans = [];
  for (const r of rows) {
    const nr = NOREPLY_RE.exec(r.email);
    const brand = nr ? null : brandOf(r.name);
    if (brand) {
      const a = agents.get(brand) ?? { name: BRANDS[brand].title, brand, commits: 0, agent: true };
      a.commits += r.commits;
      agents.set(brand, a);
      continue;
    }
    r.key = `n:${r.name.toLowerCase()}`;
    join(`e:${r.email.toLowerCase()}`, r.key);
    if (nr) {
      join(r.key, `id:${nr[1]}`);
      join(`n:${nr[2].toLowerCase()}`, `id:${nr[1]}`);
      if (!login.has(Number(nr[1]))) login.set(Number(nr[1]), nr[2]);
    }
    humans.push(r);
  }
  const idOf = new Map([...parent.keys()].filter((k) => k.startsWith("id:")).map((k) => [find(k), Number(k.slice(3))]));
  const people = new Map();
  let hidden = 0;
  for (const r of humans) {
    const id = idOf.get(find(r.key));
    if (!id) {
      hidden++;
      continue;
    }
    const p = people.get(id) ?? { names: new Map(), commits: 0 };
    p.commits += r.commits;
    p.names.set(r.name, (p.names.get(r.name) ?? 0) + r.commits);
    people.set(id, p);
  }
  const list = [...people].map(([id, p]) => ({
    name: [...p.names].sort((a, b) => b[1] - a[1])[0][0],
    login: login.get(id) ?? "",
    avatar: `https://avatars.githubusercontent.com/u/${id}`,
    commits: p.commits,
    agent: false,
  }));
  return { list: [...list, ...agents.values()].sort((a, b) => b.commits - a.commits).slice(0, 48), hidden };
}

const latestTag = (pattern) => git(["tag", "--sort=-creatordate", "--list", pattern]).split("\n").filter(Boolean)[0] ?? "";

const wall = contributors(await ghContributors());
const content = {
  builtAt: new Date().toISOString(),
  commit: git(["rev-parse", "--short", "HEAD"]) || process.env.GITHUB_SHA?.slice(0, 7) || "本地",
  latestCli: latestTag("cli-v*"),
  latestAndroid: latestTag("android-*"),
  plugins: plugins(),
  changelog: changelog(),
  contributors: wall.list,
  hiddenContributors: wall.hidden,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(content, null, 2));
console.log(`gen:content 插件 ${content.plugins.length}, 更新 ${content.changelog.length}, 贡献者 ${content.contributors.length}, ${content.commit}`);
