#!/usr/bin/env node
// 独立评审节点 (#769): PR 打开或推了新提交时组交接物, 带时间戳 HMAC 签名 POST 一次给 AIOA, 不等评审回复
//   node tools/review-node.mjs            CI 用: 读 GITHUB_EVENT_PATH 的 pull_request, 只读令牌 GITHUB_TOKEN 调 REST
//   node tools/review-node.mjs --self-test 纯函数自测
// 需要: AIOA_BASE, WORKFLOW_HOOK_SECRET, AIOA_REVIEW_GRANT (评审 Agent 的令牌 id), AIOA_ALERT_CHANNEL (告警群号); 缺一项跳过
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isBehavior } from "./check-aop.mjs";
import { detect } from "./cf-gate.mjs";

// 下面几项照抄协议 protocol/src/v1/workflow.ts (.mjs 不能导入 TS), 改协议时同步
export const PATH_WORKFLOW_REVIEW = "/api/v1/workflow/review";
export const WF_TS_HEADER = "X-Workflow-Timestamp";
export const WF_SIG_HEADER = "X-Workflow-Signature";
const WF_SIG_PREFIX = "sha256=";
export const WF_DIFF_MAX = 60_000;
const ISSUES_MAX = 10;
const SHOTS_MAX = 30;
const FILES_MAX = 3000;
const PER_PAGE = 100;
const POST_TIMEOUT_MS = 15_000;
// issue 正文与功能阐述各截到这么长, 交接物不至于太大
const ISSUE_TEXT_MAX = 20_000;
const BRIEF_MARK = "## 功能阐述";
const UI_DIRS = ["client/web/", "client/android/"];
const API = process.env.GITHUB_API_URL || "https://api.github.com";
const AUTHOR_RE = /^\s*作者会话\s*[:：]\s*(\S+)\s*$/m;
const REF_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\s*:?\s+#(\d+)/gi;
const IMG_RES = [/!\[[^\]]*\]\((https:\/\/[^)\s]+)\)/g, /<img\b[^>]*\bsrc=["'](https:\/\/[^"']+)["']/gi];

/** 正文里 Closes / Fixes / Resolves / Refs 的 issue 号, 去重保序, 最多 10 个。 */
export const refsOf = (body) => [...new Set([...(body || "").matchAll(REF_RE)].map((m) => Number(m[1])))].slice(0, ISSUES_MAX);

/** 几段 Markdown 里的图片链接 (只要 https), 去重保序。 */
export const imagesOf = (...bodies) => [...new Set(bodies.flatMap((b) => IMG_RES.flatMap((re) => [...(b || "").matchAll(re)].map((m) => m[1]))))].slice(0, SHOTS_MAX);

/** issue 评论里最新一条首行是 "## 功能阐述" 的正文。 */
export const briefOf = (comments) => comments.filter((c) => (c.body || "").replace(/^\uFEFF/, "").trimStart().split(/\r?\n/)[0].trim() === BRIEF_MARK).pop()?.body;

export const authorSessionOf = (body) => AUTHOR_RE.exec(body || "")?.[1];

/** diff 截到上限并标明。 */
export const clip = (diff) => (diff.length > WF_DIFF_MAX ? { diff: diff.slice(0, WF_DIFF_MAX), diffTruncated: true } : { diff, diffTruncated: false });

/** 门禁: ui 改了两端界面目录, billing 按 cf-gate-rules.json 碰了 CF 计费面, newFiles 新增的行为文件 (check-aop 的口径)。 */
export const gatesOf = (files) => ({
  ui: files.some((f) => UI_DIRS.some((d) => f.filename.startsWith(d))),
  billing: detect(files).triggered,
  newFiles: files.filter((f) => f.status === "added" && isBehavior(f.filename)).map((f) => f.filename),
});

export const sign = (secret, ts, raw) => WF_SIG_PREFIX + createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");

async function gh(path, accept = "application/vnd.github+json") {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28" } });
  if (!res.ok) throw new Error(`GitHub ${path} 返回 ${res.status}`);
  return accept.endsWith("diff") ? res.text() : res.json();
}

async function all(path, max) {
  const out = [];
  for (let page = 1; out.length < max; page++) {
    const batch = await gh(`${path}${path.includes("?") ? "&" : "?"}per_page=${PER_PAGE}&page=${page}`);
    out.push(...batch);
    if (batch.length < PER_PAGE) break;
  }
  return out.slice(0, max);
}

/** 按 pull_request 事件组交接物 (只读 REST)。 */
export async function handoffOf(repo, pr, env) {
  const n = pr.number;
  const files = await all(`/repos/${repo}/pulls/${n}/files`, FILES_MAX);
  // 太大的 PR GitHub 不给整份 diff, 退回各文件的补丁
  const raw = await gh(`/repos/${repo}/pulls/${n}`, "application/vnd.github.diff").catch(() => files.map((f) => `diff --git a/${f.filename} b/${f.filename}\n${f.patch ?? ""}`).join("\n"));
  const comments = await all(`/repos/${repo}/issues/${n}/comments`, FILES_MAX);
  const issues = [];
  for (const i of refsOf(pr.body)) {
    const issue = await gh(`/repos/${repo}/issues/${i}`).catch(() => null);
    if (!issue) continue;
    const brief = briefOf(await all(`/repos/${repo}/issues/${i}/comments`, FILES_MAX));
    issues.push({ number: i, title: issue.title ?? "", body: (issue.body ?? "").slice(0, ISSUE_TEXT_MAX), ...(brief ? { brief: brief.slice(0, ISSUE_TEXT_MAX) } : {}) });
  }
  const author = authorSessionOf(pr.body);
  return {
    pr: { repo, number: n, sha: pr.head.sha, url: pr.html_url, title: pr.title ?? "", body: pr.body ?? "", author: pr.user?.login ?? "" },
    ...clip(raw),
    files: files.map((f) => f.filename),
    issues,
    shots: imagesOf(pr.body, ...comments.map((c) => c.body)),
    gates: gatesOf(files),
    reviewer: env.AIOA_REVIEW_GRANT,
    alert: env.AIOA_ALERT_CHANNEL,
    ...(author ? { authorSession: author } : {}),
  };
}

async function main() {
  const env = process.env;
  const need = ["AIOA_BASE", "WORKFLOW_HOOK_SECRET", "AIOA_REVIEW_GRANT", "AIOA_ALERT_CHANNEL"].filter((k) => !env[k]);
  if (need.length) return console.log(`没配 ${need.join(", ")}, 跳过独立评审节点`);
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const pr = event.pull_request;
  if (!pr || pr.draft) return console.log("不是可评审的 PR, 跳过");
  const raw = JSON.stringify(await handoffOf(env.GITHUB_REPOSITORY, pr, env));
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(`${env.AIOA_BASE.replace(/\/+$/, "")}${PATH_WORKFLOW_REVIEW}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", [WF_TS_HEADER]: ts, [WF_SIG_HEADER]: sign(env.WORKFLOW_HOOK_SECRET, ts, raw) },
    body: raw,
    signal: AbortSignal.timeout(POST_TIMEOUT_MS),
  });
  const text = await res.text();
  console.log(`AIOA 回应 ${res.status}: ${text.slice(0, 500)}`);
  if (!res.ok) process.exit(1);
}

function selfTest() {
  const checks = [];
  const expect = (name, got, want) => checks.push([name, JSON.stringify(got) === JSON.stringify(want), got, want]);
  expect("关联 issue", refsOf("Closes #769\nRefs #768, fixes #1\nrefs: #769\n不是 #5"), [769, 768, 1]);
  expect("图片链接", imagesOf("![a](https://x/a.png) ![b](http://x/b.png)", '<img width="3" src="https://x/c.png">', "![a](https://x/a.png)"), ["https://x/a.png", "https://x/c.png"]);
  expect("功能阐述取最新一条", briefOf([{ body: "## 功能阐述\n旧" }, { body: "别的" }, { body: "\uFEFF## 功能阐述\r\n新" }]), "\uFEFF## 功能阐述\r\n新");
  expect("没有功能阐述", briefOf([{ body: "## 交互评审" }]), undefined);
  expect("作者会话", [authorSessionOf("x\n作者会话: ctx_1\n"), authorSessionOf("作者会话：ctx_2"), authorSessionOf("无")], ["ctx_1", "ctx_2", undefined]);
  expect("diff 截断", [clip("a".repeat(WF_DIFF_MAX + 5)).diff.length, clip("a".repeat(WF_DIFF_MAX + 5)).diffTruncated, clip("ab").diffTruncated], [WF_DIFF_MAX, true, false]);
  const files = [
    { filename: "client/web/src/ui/X.tsx", status: "modified", patch: "@@ -1 +1 @@\n+x" },
    { filename: "server/src/workflow/points.ts", status: "added", patch: "@@ -0,0 +1 @@\n+x" },
    { filename: "server/test/w.test.ts", status: "added", patch: "@@ -0,0 +1 @@\n+x" },
  ];
  expect("门禁", gatesOf(files), { ui: true, billing: true, newFiles: ["server/src/workflow/points.ts"] });
  expect("只改文档不碰计费面", gatesOf([{ filename: "docs/x.md", status: "added", patch: "" }]), { ui: false, billing: false, newFiles: [] });
  expect("签名", sign("k", "1", "{}"), `sha256=${createHmac("sha256", "k").update("1.{}").digest("hex")}`);
  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, , got, want] of failed) console.error(`失败: ${name}, 期望 ${JSON.stringify(want)}, 实际 ${JSON.stringify(got)}`);
  if (failed.length) process.exit(1);
  console.log(`review-node 自测 ${checks.length} 条通过`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv[2] === "--self-test") selfTest();
  else await main();
}
