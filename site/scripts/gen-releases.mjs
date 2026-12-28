// 更新日志: 与 App 更新页同源 (#787), 由 tools/release_notes.py --web 读合入 PR 的 ## 更新说明, 合入日 (UTC+8) 一天一版
// 读不到 (没有 gh 或没联网) 时退回 git 历史里的提交标题 (feat / fix / perf), 同样一天一版; 两者都没有就是空表, 页面写明
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const COMMIT_RE = /^(feat|fix|perf)(\(([^)]+)\))?!?:\s*(.+?)(?:\s*\(#(\d+)\))?$/;
const GIT_MAX_DAYS = 60;
const TZ_MS = 8 * 3600 * 1000;
const SIDE = { android: "android", web: "web" };

export const areasOf = (root) => {
  try {
    return JSON.parse(readFileSync(join(root, "protocol/src/v1/release-areas.json"), "utf8"));
  } catch {
    return { areas: [], other: "其他" };
  }
};

function fromPrs(root) {
  const dir = mkdtempSync(join(tmpdir(), "site-notes-"));
  const out = join(dir, "notes.json");
  try {
    const env = { ...process.env };
    if (!env.GH_TOKEN && env.GITHUB_TOKEN) env.GH_TOKEN = env.GITHUB_TOKEN;
    execFileSync("python3", [join(root, "tools/release_notes.py"), "--web", "--out", out], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"], timeout: 600000 });
    return existsSync(out) ? JSON.parse(readFileSync(out, "utf8")).versions ?? [] : [];
  } catch (e) {
    console.error(`release_notes.py 没跑成: ${e.message.split("\n")[0]}`);
    return [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function fromGit(git, other) {
  const days = new Map();
  for (const line of git(["log", "--first-parent", "--format=%ct%x09%s", "HEAD"]).split("\n")) {
    const [ct, subject] = line.split("\t");
    const m = subject && COMMIT_RE.exec(subject);
    if (!m) continue;
    const d = new Date(Number(ct) * 1000 + TZ_MS);
    const day = d.toISOString().slice(0, 10);
    if (!days.has(day)) {
      if (days.size >= GIT_MAX_DAYS) break;
      days.set(day, { version: `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()}`, day, items: [] });
    }
    const scope = (m[3] ?? "").toLowerCase();
    days.get(day).items.push({ area: other, text: m[4], kind: m[1], pr: m[5] ? Number(m[5]) : null, ...(SIDE[scope] ? { side: SIDE[scope] } : {}) });
  }
  return [...days.values()];
}

// 版本摘要: 只用这一版自己的条目算 (条数与最多的功能区), 不另写文案
function summary(items, order) {
  const count = new Map();
  for (const it of items) count.set(it.area, (count.get(it.area) ?? 0) + 1);
  const top = [...count].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])).slice(0, 3).map(([a]) => a);
  const feat = items.filter((x) => x.kind === "feat").length;
  return `${items.length} 条更新${feat ? `, 其中 ${feat} 条新功能` : ""}; 主要在 ${top.join(", ")}`;
}

export function releases(root, git) {
  const { areas, other } = areasOf(root);
  let versions = fromPrs(root);
  let source = "prs";
  if (!versions.length) {
    versions = fromGit(git, other);
    source = versions.length ? "git" : "none";
  }
  const order = [...new Set([...areas, other])];
  const list = versions.map((v) => {
    const items = v.items.map((x) => ({ area: x.area, text: x.text, kind: x.kind ?? "other", client: x.side ?? null, pr: x.pr ?? null, ...(x.topic ? { topic: x.topic } : {}) }));
    items.sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area) || (a.pr ?? 0) - (b.pr ?? 0));
    return { version: v.version, date: v.day, summary: summary(items, order), items };
  });
  return { list, source, areas: order };
}
