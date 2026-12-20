#!/usr/bin/env node
// 交互门禁 (#502): PR 引用的 issue 要有 "## 功能阐述" 评论 (含 "### 切点", #578), 改了界面的 PR 还要有结论为通过的 "## 交互评审";
// 切面棘轮 (#578): 用本文件旁边的 check-aop.mjs (CI 里是 base 分支的) 核 PR 合进 base 后的树, 结论并进同一个状态
//   node tools/ixd-gate.mjs --self-test   规则自测
//   node tools/ixd-gate.mjs --pr <N>      只读核对一个 PR, 不写状态 (要 GH_TOKEN 或 GITHUB_TOKEN, 在仓库里跑)
//   node tools/ixd-gate.mjs --event       CI 用: 按 GITHUB_EVENT_* 找到受影响的 PR, 把结论写成提交状态 ixd-gate
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CONTEXT = "ixd-gate";
const SPEC_MARK = "## 功能阐述";
const REVIEW_MARK = "## 交互评审";
// 切面放行 (#578): check-aop 的 review 项 (新 raise, 新 registered) 要主人或协作者在 PR 上发首行为它的评论, 逐行贴出每一项
const AOP_MARK = "## 切面放行";
// 敏捷默认 (2026-12-19 主人): 切面放行只在主人明确要走 review 时才要, PR 打这些标签之一才核; 没打标签 review 项只列出, 不拦合入
const REVIEW_LABELS = new Set(["需评审", "review"]);
const SPEC_SECTIONS = ["### 做什么", "### 入口", "### 交互步骤", "### 对标", "### 不做", "### 切点"];
// 切点段 (#578): 写出切点 id (`push.decide`, `ui.msg.actions`), 或整段以 "无, 理由: <非空>" 开头; "不涉及" "暂无" "N/A" 这类都不算
const POINT_SECTION = "### 切点";
const POINT_ID = /(?<![\w./-])[a-z][\w-]*(?:\.[a-z][\w-]*)+(?![\w/.-])/g;
const NOT_POINT = /\.(md|ts|tsx|kt|kts|js|mjs|json|ya?ml|css|html|com|org|io|dev|net|cn)$|^e\.g$/;
const NO_POINT = /^[-*]?\s*无, 理由: \S/;
// 第一行是这些标记却不是 "无, 理由: ..." 的, 后面写了 id 也拦 (先说 "不涉及" 再列 id 自相矛盾)
const NO_MARK = /^[-*]?\s*(无|不涉及|暂无|待定|n\/a)/i;
// 切点 id 的域 (设计 docs/design/aop.md 第 4 到 5 节); 插件自己的切点是 <插件 id>.<动作>, 至少三段
const POINT_DOMAINS = new Set(["message", "push", "agent", "prompt", "perm", "msg", "sched", "ingest", "ui", "chat", "room", "aop"]);
const isPointId = (id) => !NOT_POINT.test(id) && (POINT_DOMAINS.has(id.split(".")[0]) || id.split(".").length >= 3);
const REVIEW_SECTIONS = ["### 对标", "### 问题"];
const BENCH_SECTION = "### 对标";
const ISSUE_SECTION = "### 问题";
const VERDICT = /^结论\s*[:：]\s*(通过|不通过)\s*$/;
const BLOCKER = /^[-*]\s*\[(致命|主要)\]/;
const RESOLVED = "[已解决]";
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const IMS = ["微信", "企业微信", "QQ", "飞书", "Lark", "钉钉", "Telegram", "Slack", "Discord", "WhatsApp", "Teams", "LINE", "Signal", "Element"];
const REF = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\s*:?\s+#(\d+)\b/gi;
// 界面文件: 两端的页面, 组件, 样式与资源; 单测, 自测, 截图台不算
const UI_PATHS = [
  /^client\/web\/index\.html$/,
  /^client\/web\/src\/.+\.(tsx|css)$/,
  /^client\/android\/app\/src\/main\/java\/.+\/ui\/.+\.kt$/,
  /^client\/android\/app\/src\/main\/res\//,
  /^client\/android\/ui\/src\/commonMain\//,
];
const NOT_UI = [/\.(check|harness|test)\.tsx$/];
const API = process.env.GITHUB_API_URL || "https://api.github.com";
const REPO = process.env.GITHUB_REPOSITORY || "HengXin666/HX-AIOA";

const lines = (body) =>
  (body || "")
    .replace(/^\uFEFF/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/);
const firstLine = (body) =>
  lines(body)
    .find((l) => l.trim() !== "")
    ?.trim() ?? "";
const mentionsIm = (text) => IMS.some((n) => text.toLowerCase().includes(n.toLowerCase()));

/** 切点段: 第一行是 "无, 理由: ...", 或第一行不是 "无" 一类标记且写出了至少一个切点 id (已知的域开头, 或三段以上的插件切点; 文件名, 域名不算)。 */
export const pointsOk = (lines) =>
  NO_POINT.test(lines[0]) || (!NO_MARK.test(lines[0] ?? "") && lines.some((l) => [...l.matchAll(POINT_ID)].some(([id]) => isPointId(id))));

/** 按 ### 标题切段, 值是段内非空行。 */
function sections(body) {
  const out = new Map();
  let cur = null;
  for (const raw of lines(body)) {
    const l = raw.trim();
    if (l.startsWith("### ")) {
      cur = l;
      out.set(cur, []);
    } else if (l.startsWith("## ")) cur = null;
    else if (cur && l !== "") out.get(cur).push(l);
  }
  return out;
}

export function issueRefs(prBody) {
  const refs = new Set();
  for (const m of lines(prBody).join("\n").matchAll(REF)) refs.add(Number(m[1]));
  return [...refs].sort((a, b) => a - b);
}

export const isUiFile = (f) => UI_PATHS.some((r) => r.test(f)) && !NOT_UI.some((r) => r.test(f));

/** 带标记的评论里取最新一条, 只认有写权限的人。 */
function latest(notes, mark) {
  return notes
    .filter((n) => TRUSTED.has(n.association) && firstLine(n.body) === mark)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);
}

function checkSpec(issue, ui) {
  const where = `#${issue.number}`;
  if (issue.isPR) return [`${where} 是 PR 不是 issue, Closes / Refs 要指向 issue`];
  const note = latest(issue.comments, SPEC_MARK);
  if (!note) return [`${where} 没有首行为 "${SPEC_MARK}" 的评论`];
  const secs = sections(note.body);
  const errs = SPEC_SECTIONS.filter((s) => !secs.get(s)?.length).map((s) => `${where} 的功能阐述缺 "${s}" 或该段为空`);
  if (ui && secs.get(BENCH_SECTION)?.length && !mentionsIm(secs.get(BENCH_SECTION).join(" ")))
    errs.push(`${where} 的功能阐述 "${BENCH_SECTION}" 没写对照的主流 IM (${IMS.slice(0, 7).join(" / ")} 等)`);
  const point = secs.get(POINT_SECTION) ?? [];
  if (point.length && !pointsOk(point))
    errs.push(`${where} 的功能阐述 "${POINT_SECTION}" 要逐行写切点 id (如 push.decide), 确实不挂写 "无, 理由: <理由>" (#578)`);
  return errs;
}

function checkReview(notes) {
  const note = latest(notes, REVIEW_MARK);
  if (!note) return [`改了界面, PR 上没有首行为 "${REVIEW_MARK}" 的评论或 review`];
  const secs = sections(note.body);
  const errs = REVIEW_SECTIONS.filter((s) => !secs.has(s)).map((s) => `交互评审缺 "${s}" 段`);
  if (secs.get(BENCH_SECTION) && !mentionsIm(secs.get(BENCH_SECTION).join(" "))) errs.push(`交互评审 "${BENCH_SECTION}" 没写对照的主流 IM`);
  const last =
    lines(note.body)
      .filter((l) => l.trim() !== "")
      .at(-1)
      ?.trim() ?? "";
  const verdict = VERDICT.exec(last)?.[1];
  if (!verdict) errs.push(`交互评审最后一行要是 "结论: 通过" 或 "结论: 不通过"`);
  else if (verdict !== "通过") errs.push("最新的交互评审结论是不通过");
  const open = (secs.get(ISSUE_SECTION) ?? []).filter((l) => BLOCKER.test(l) && !l.includes(RESOLVED));
  if (verdict === "通过" && open.length) errs.push(`交互评审还有 ${open.length} 条致命 / 主要问题没标 ${RESOLVED}, 不能结论通过`);
  return errs;
}

const bare = (l) => l.trim().replace(/^[-*]\s+/, "").replaceAll("`", "");

/**
 * 切面棘轮的结论; aop 为 null 表示 base 还没有 check-aop (引入它的那个 PR), 不核。
 * review 项不能只靠理由放行: 最新一条 "## 切面放行" 要逐行写出每一项 (次数, 文件, 理由一字不差), 改了内容就要重新放行。
 */
function checkAop(aop, notes, review = false) {
  if (!aop) return [];
  const errs = aop.errors.map((e) => `切面棘轮: ${e}`);
  if (!review) return errs;
  const note = latest(notes, AOP_MARK);
  const ok = new Set(note ? lines(note.body).map(bare) : []);
  const miss = aop.review.filter((r) => !ok.has(bare(r)));
  if (miss.length) errs.push(`切面棘轮有 ${miss.length} 项要主人放行 (PR 上发首行 "${AOP_MARK}" 的评论, 逐行贴出): ${miss.join("; ")}`);
  return errs;
}

/** 纯规则: 输入 PR 的正文, 改动文件, 引用的 issue 及其评论, PR 上的评论与 review, base 版 check-aop 的结果。 */
export function evaluate({ body, files, issues, prNotes, aop = null, review = false }) {
  const refs = issueRefs(body);
  const ui = files.some(isUiFile);
  const problems = [];
  if (!refs.length) problems.push("PR 正文没有 Closes #N 或 Refs #N");
  for (const n of refs) {
    const issue = issues.find((i) => i.number === n);
    problems.push(...(issue ? checkSpec(issue, ui) : [`#${n} 不存在`]));
  }
  if (ui) problems.push(...checkReview(prNotes));
  problems.push(...checkAop(aop, prNotes, review));
  const notices = !review && aop?.review.length ? [`切面棘轮有 ${aop.review.length} 项新登记/提高 (没打 "需评审" 标签, 默认不拦): ${aop.review.join("; ")}`] : [];
  return { ok: problems.length === 0, ui, refs, problems, notices };
}

async function gh(path, init = {}) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) throw new Error("缺少 GITHUB_TOKEN / GH_TOKEN");
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${init.method || "GET"} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function all(path) {
  const out = [];
  for (let page = 1; ; page++) {
    const batch = await gh(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    if (!batch?.length) return out;
    out.push(...batch);
    if (batch.length < 100) return out;
  }
}

const note = (c, at) => ({ body: c.body || "", association: c.author_association, at });

async function loadIssue(number) {
  const issue = await gh(`/repos/${REPO}/issues/${number}`);
  if (!issue) return null;
  const comments = await all(`/repos/${REPO}/issues/${number}/comments`);
  return { number, isPR: Boolean(issue.pull_request), comments: comments.map((c) => note(c, c.updated_at)) };
}

const AOP_SCRIPT = fileURLToPath(new URL("./check-aop.mjs", import.meta.url));
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

/**
 * 用本文件旁边的 check-aop.mjs 核 PR: 在临时工作树里把 PR 头合进 base, 按 base 的棘轮数。
 * CI 检出的是 base 分支, 所以 PR 改了 check-aop.mjs 或棘轮改不了这一步; 改 workflow 的见 ixd-gate.yml 顶部。
 */
function aopOf(pr) {
  if (!existsSync(AOP_SCRIPT)) return null;
  const base = `refs/remotes/origin/${pr.base.ref}`;
  const head = `refs/remotes/aop/pr-${pr.number}`;
  const dir = mkdtempSync(join(tmpdir(), "aop-"));
  try {
    sh("git", ["fetch", "-q", "--no-tags", "origin", `+refs/heads/${pr.base.ref}:${base}`, `+refs/pull/${pr.number}/head:${head}`]);
    sh("git", ["worktree", "add", "-q", "--detach", dir, base]);
    try {
      sh("git", ["-c", "user.name=ixd-gate", "-c", "user.email=ixd-gate@localhost", "merge", "-q", "--no-edit", head], dir);
    } catch {
      return { errors: [`#${pr.number} 和 ${pr.base.ref} 有冲突, 跟上 ${pr.base.ref} 后再核`], review: [] };
    }
    return JSON.parse(sh(process.execPath, [AOP_SCRIPT, "--json", "--base", base], dir));
  } catch (e) {
    return { errors: [`check-aop 没跑起来: ${String(e.stderr || e.message).split("\n").find((l) => /Error|找不到/.test(l)) ?? e.message}`], review: [] };
  } finally {
    try {
      sh("git", ["worktree", "remove", "--force", dir]);
    } catch {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

async function judge(number) {
  const pr = await gh(`/repos/${REPO}/pulls/${number}`);
  if (!pr) throw new Error(`#${number} 不是 PR`);
  const files = (await all(`/repos/${REPO}/pulls/${number}/files`)).map((f) => f.filename);
  const issues = (await Promise.all(issueRefs(pr.body).map(loadIssue))).filter(Boolean);
  const comments = await all(`/repos/${REPO}/issues/${number}/comments`);
  const reviews = await all(`/repos/${REPO}/pulls/${number}/reviews`);
  const prNotes = [...comments.map((c) => note(c, c.updated_at)), ...reviews.map((r) => note(r, r.submitted_at))];
  const aop = pr.state === "open" ? aopOf(pr) : null;
  const review = (pr.labels ?? []).some((l) => REVIEW_LABELS.has(l.name));
  return { pr, verdict: evaluate({ body: pr.body, files, issues, prNotes, aop, review }) };
}

function report(number, { ok, ui, refs, problems, notices = [] }) {
  console.log(`PR #${number}: ${ok ? "通过" : "不通过"} (引用 ${refs.map((n) => `#${n}`).join(" ") || "无"}, ${ui ? "改了界面" : "没改界面"})`);
  for (const p of problems) console.log(`  - ${p}`);
  for (const n of notices) console.log(`  · ${n}`);
}

async function affectedPrs(name, event) {
  if (name === "workflow_dispatch") return [Number(event.inputs.pr)];
  if (event.pull_request) return [event.pull_request.number];
  if (event.issue?.pull_request) return [event.issue.number];
  if (!event.issue) return [];
  const open = await all(`/repos/${REPO}/pulls?state=open`);
  return open.filter((p) => issueRefs(p.body).includes(event.issue.number)).map((p) => p.number);
}

async function runEvent() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const run = `${process.env.GITHUB_SERVER_URL}/${REPO}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  for (const number of await affectedPrs(process.env.GITHUB_EVENT_NAME, event)) {
    const { pr, verdict } = await judge(number);
    report(number, verdict);
    if (pr.state !== "open") continue;
    const description = (verdict.ok ? "功能阐述与交互评审齐全" : verdict.problems[0]).slice(0, 140);
    await gh(`/repos/${REPO}/statuses/${pr.head.sha}`, {
      method: "POST",
      body: JSON.stringify({ state: verdict.ok ? "success" : "failure", context: CONTEXT, description, target_url: run }),
    });
  }
}

function selfTest() {
  const at = (m) => `2026-12-07T00:0${m}:00Z`;
  const spec = (bench = "对照 Telegram: 长按消息出菜单", point = "ui.msg.actions: 多选一项由 core:msg-actions 给出") =>
    [
      SPEC_MARK,
      "### 做什么",
      "让用户批量转发",
      "### 入口",
      "长按消息",
      "### 交互步骤",
      "1. 长按 2. 选多选",
      "### 对标",
      bench,
      "### 不做",
      "+ 菜单里不放多选",
      "### 切点",
      point,
    ].join("\n");
  const review = (verdict, issues = "- [次要] 图标偏小") => [REVIEW_MARK, "### 对标", "微信 / Telegram", "### 问题", issues, `结论: ${verdict}`].join("\n");
  const issue = (body, association = "OWNER") => ({ number: 7, isPR: false, comments: [{ body, association, at: at(1) }] });
  const base = { body: "## Why\n...\nCloses #7", files: ["server/src/a.ts"], issues: [issue(spec())], prNotes: [] };
  const ui = { ...base, files: ["client/web/src/ui/chat/Composer.tsx"] };
  const pass = (r) => ({ body: r, association: "OWNER", at: at(2) });
  const cases = [
    ["非界面 PR, 阐述齐全", base, true],
    ["没有 Closes", { ...base, body: "## Why\n修了点东西" }, false],
    ["HTML 注释里的 Closes 不算", { ...base, body: "<!-- Closes #7 -->" }, false],
    ["Refs 也算", { ...base, body: "Refs #7" }, true],
    ["issue 没有阐述", { ...base, issues: [{ number: 7, isPR: false, comments: [] }] }, false],
    ["阐述首行不对", { ...base, issues: [issue(`说明\n${spec()}`)] }, false],
    ["阐述缺段", { ...base, issues: [issue(spec().replace("### 不做\n+ 菜单里不放多选", ""))] }, false],
    ["阐述缺切点段", { ...base, issues: [issue(spec().replace(/\n### 切点[\s\S]*$/, ""))] }, false],
    ["切点段为空", { ...base, issues: [issue(spec(undefined, ""))] }, false],
    ["切点写无带理由", { ...base, issues: [issue(spec(undefined, "无, 理由: 只改 CI 脚本, 没有用户能看到的行为"))] }, true],
    ["切点只写无", { ...base, issues: [issue(spec(undefined, "无"))] }, false],
    ["切点写无没理由", { ...base, issues: [issue(spec(undefined, "- 无。以后再说"))] }, false],
    ["切点写的是 id", { ...base, issues: [issue(spec(undefined, "- push.decide: core:notify-modes"))] }, true],
    ["切点 id 带反引号", { ...base, issues: [issue(spec(undefined, "- `ui.msg.actions` 加一项"))] }, true],
    ["插件自己的三段切点", { ...base, issues: [issue(spec(undefined, "- `x.hark.deliver` 认领自己的包"))] }, true],
    ["切点 id 写在句中", { ...base, issues: [issue(spec(undefined, "本议题定义切点本身。第一批: `message.beforeSave` `push.decide`"))] }, true],
    ...["不涉及", "暂无", "- 待定", "N/A", "无，以后再说", "无 (以后再说)", "无, 理由:", "无，理由: 只改 CI", "见 aop.md", "- docs/aop.md", "参考 github.com", "无, e.g. 以后", "参考 example.ai", "换 icon.svg", "不涉及 push.decide", "无 (以后) ui.msg.actions"].map(
      (t) => [`切点写 "${t}" 拦下`, { ...base, issues: [issue(spec(undefined, t))] }, false],
    ),
    ["路人写的阐述不算", { ...base, issues: [issue(spec(), "NONE")] }, false],
    ["引用的是 PR", { ...base, issues: [{ ...issue(spec()), isPR: true }] }, false],
    ["引用的 issue 不存在", { ...base, issues: [] }, false],
    ["界面 PR 没有交互评审", ui, false],
    ["界面 PR 评审通过", { ...ui, prNotes: [pass(review("通过"))] }, true],
    ["界面 PR 阐述没对标 IM", { ...ui, issues: [issue(spec("参考设计稿"))], prNotes: [pass(review("通过"))] }, false],
    ["评审不通过", { ...ui, prNotes: [pass(review("不通过"))] }, false],
    ["最新一条评审说了算", { ...ui, prNotes: [pass(review("通过")), { ...pass(review("不通过")), at: at(3) }] }, false],
    ["有主要问题却写通过", { ...ui, prNotes: [pass(review("通过", "- [主要] 多选放在 + 菜单"))] }, false],
    ["主要问题已解决可通过", { ...ui, prNotes: [pass(review("通过", "- [主要] 多选放在 + 菜单 [已解决]"))] }, true],
    ["结论不是最后一行", { ...ui, prNotes: [pass(`${review("通过")}\n补充`)] }, false],
    // 切面棘轮 (#578): 用 base 分支的 check-aop 核 PR 的合并树, 结论并进 ixd-gate
    ["切面棘轮报错拦下", { ...base, aop: { errors: ["server/src/c.ts 写了路由常量 1 次 (base 0)"], review: [] } }, false],
    ["base 还没有 check-aop 不核", { ...base, aop: null }, true],
    ["切面棘轮干净放行", { ...base, aop: { errors: [], review: [] } }, true],
    // 放行要可核对的批准 (#578): 新的 raise / registered 只写理由不够, 要主人在 PR 上发 "## 切面放行" 逐行贴出
    ...(() => {
      const item = "提高 server/src/chat.ts 的 fires 到 2 次, 理由: 迁移期临时";
      const item2 = "新登记行为文件 server/src/c.ts: 写死: 只是常量表";
      const aop = { errors: [], review: [item, item2] };
      const ok = (body, association = "OWNER") => ({ body, association, at: at(4) });
      const approve = (...items) => ["## 切面放行", ...items.map((i) => `- \`${i}\``)].join("\n");
      return [
        ["没打需评审标签: review 项不拦", { ...base, aop }, true],
        ["没打标签但棘轮报错仍拦", { ...base, aop: { ...aop, errors: ["server/src/c.ts 写了路由常量 1 次 (base 0)"] } }, false],
        ["打了需评审标签没放行拦下", { ...base, aop, review: true }, false],
        ["主人逐行放行通过", { ...base, aop, review: true, prNotes: [ok(approve(item, item2))] }, true],
        ["放行漏了一项拦下", { ...base, aop, review: true, prNotes: [ok(approve(item))] }, false],
        ["放行的次数和现在的不一样拦下", { ...base, aop, review: true, prNotes: [ok(approve(item.replace("2 次", "1 次"), item2))] }, false],
        ["路人发的放行不算", { ...base, aop, review: true, prNotes: [ok(approve(item, item2), "NONE")] }, false],
        ["首行不是切面放行不算", { ...base, aop, review: true, prNotes: [ok(`放行\n${approve(item, item2)}`)] }, false],
        ["只认最新一条放行", { ...base, aop, review: true, prNotes: [ok(approve(item, item2)), { ...ok(approve(item)), at: at(5) }] }, false],
      ];
    })(),
    ["自测文件不算界面", { ...base, files: ["client/web/src/ui/chat/collab.check.tsx", "client/web/src/core/outbox.ts"] }, true],
    ["安卓页面算界面", { ...base, files: ["client/android/app/src/main/java/com/hengxin/aioa/ui/chat/Composer.kt"] }, false],
    ["安卓长连接不算界面", { ...base, files: ["client/android/app/src/main/java/com/hengxin/aioa/link/Link.kt"] }, true],
  ];
  let failed = 0;
  for (const [name, input, want] of cases) {
    const got = evaluate(input);
    if (got.ok !== want) {
      failed++;
      console.error(`失败: ${name}, 期望 ${want ? "通过" : "拦下"}, 实际 ${got.ok ? "通过" : "拦下"} ${got.problems.join("; ")}`);
    }
  }
  if (failed) process.exit(1);
  console.log(`ixd-gate 自测 ${cases.length} 条通过`);
}

const [arg, value] = process.argv.slice(2);
if (arg === "--self-test") selfTest();
else if (arg === "--pr") {
  const { verdict } = await judge(Number(value));
  report(value, verdict);
  process.exit(verdict.ok ? 0 : 1);
} else if (arg === "--event") await runEvent();
else {
  console.error("用法: node tools/ixd-gate.mjs --self-test | --pr <N> | --event");
  process.exit(2);
}
