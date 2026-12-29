#!/usr/bin/env node
// CF 额度评审 (#767): 碰到 CF 计费面的 PR 要有结论为通过的 "## CF 额度评审"; 碰没碰与风险写法全按 cf-gate-rules.json
//   node tools/cf-gate.mjs --self-test        规则自测 (夹具在 tools/cf-gate-fixtures)
//   node tools/cf-gate.mjs --diff <文件|->     本机只做检测: 打印触发原因与风险标记 (输入是 git diff 的输出)
//   node tools/cf-gate.mjs --lint <评审> [diff]  发评论前自查评审草稿
//   node tools/cf-gate.mjs --pr <N>           只读核对一个 PR, 不写状态 (要 GH_TOKEN 或 GITHUB_TOKEN)
//   node tools/cf-gate.mjs --event            CI 用: 按 GITHUB_EVENT_* 找到 PR, 把结论写成提交状态 cf-gate
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { botHint, latestTrusted, loginOf, ownerApprovedHead, trustCases } from "./gate-trust.mjs";

const CONTEXT = "cf-gate";
export const MARK = "## CF 额度评审";
const SECTIONS = ["### 基线", "### 估算", "### 最费路径", "### 缓解"];
const EST_SECTION = "### 估算";
const FLAG_SECTION = "### 风险标记";
const ADD_COL = "增加";
const TODO = "待填";
const VERDICT = /^结论\s*[:：]\s*(通过|需改)\s*$/;
const REVIEWER = /^评审人\s*[:：]\s*\S.*同会话\s*[:：]\s*(是|否)\s*$/;
const COMMENT = /^\s*(\/\/|\/\*|\*|#|<!--)/;
const API = process.env.GITHUB_API_URL || "https://api.github.com";
const REPO = process.env.GITHUB_REPOSITORY || "HengXin666/HX-AIOA";

export const RULES = JSON.parse(readFileSync(new URL("./cf-gate-rules.json", import.meta.url), "utf8"));

// 规则表里的正则可以 "(?i)" 开头表示不分大小写 (JSON 里写不了 /x/i)
const rx = (s) => (s.startsWith("(?i)") ? new RegExp(s.slice(4), "i") : new RegExp(s));
const GLOB_PART = { "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" };
const glob = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/|\*\*|\*|\?/g, (m) => GLOB_PART[m])}$`);
const matches = (globs, f) => globs.some((g) => glob(g).test(f));
const metricLabel = (m) => m.name.replace(/\s*\(.*\)$/, "");

/** git diff 的输出切成 GitHub 文件接口的形状: [{ filename, patch }], 删掉的文件用旧路径。 */
export function parseDiff(text) {
  const files = [];
  let cur = null;
  for (const l of text.split("\n")) {
    const head = /^diff --git a\/(.+) b\/(.+)$/.exec(l);
    if (head) {
      cur = { filename: head[2], patch: "" };
      files.push(cur);
    } else if (cur && l.startsWith("+++ ") && l !== "+++ /dev/null") cur.filename = l.slice(6);
    else if (cur && (cur.patch || l.startsWith("@@"))) cur.patch += `${l}\n`;
  }
  return files;
}

/** 补丁切成段, 每段留新文件里的行 (加的与上下文), 带新行号; 段首 @@ 后的函数名也算上下文。 */
function hunks(patch) {
  const out = [];
  let cur = null;
  let n = 0;
  for (const l of patch.split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
    if (h) {
      cur = { header: h[2], lines: [] };
      out.push(cur);
      n = Number(h[1]);
    } else if (cur && !l.startsWith("-") && !l.startsWith("\\")) {
      cur.lines.push({ n: n++, added: l.startsWith("+"), text: l.slice(1) });
    }
  }
  return out.map((h) => ({ ...h, all: [h.header, ...h.lines.map((l) => l.text)].join("\n") }));
}

const riskHit = (r, line, hunk) => rx(r.re).test(line.text) && (!r.context || rx(r.context).test(hunk.all)) && (!r.unless || !rx(r.unless).test(hunk.all));

/** 纯检测: 改动文件 (带补丁) 里哪些碰了计费面, 加的行里有哪些已知费钱的写法 (每个文件每条规则一项, 带全部行号)。注释行不算。 */
export function detect(files) {
  const hits = [];
  const flags = [];
  for (const { filename: file, patch } of files) {
    if (matches(RULES.skip, file)) continue;
    const surface = RULES.surfaces.find((s) => glob(s.glob).test(file));
    if (!surface && !matches(RULES.clients.globs, file)) continue;
    const added = hunks(patch ?? "").flatMap((h) => h.lines.filter((l) => l.added && !COMMENT.test(l.text)).map((l) => ({ l, h })));
    if (surface) hits.push({ file, why: surface.why });
    else if (patch === undefined) hits.push({ file, why: `${RULES.clients.why} (拿不到补丁, 按碰到算)` });
    else {
      const p = RULES.clients.patterns.find((p) => added.some(({ l }) => rx(p.re).test(l.text)));
      if (!p) continue;
      hits.push({ file, why: `${RULES.clients.why} (加了 ${p.id})` });
    }
    for (const r of RULES.risks) {
      const at = added.filter(({ l, h }) => riskHit(r, l, h)).map(({ l }) => l);
      if (at.length) flags.push({ id: r.id, file, lines: at.map((l) => l.n), text: at[0].text.trim().slice(0, 120), why: r.why, fix: r.fix });
    }
  }
  return { triggered: hits.length > 0, hits, flags, blocks: forbidden(files) };
}

/** 硬规则 (#1115 P7): 某些文件里加了这类写法就红, 评审也放不过 (总览直连不许请求 Hub)。注释行不算。 */
export function forbidden(files) {
  const out = [];
  for (const { filename: file, patch } of files) {
    for (const r of RULES.forbid ?? []) {
      if (!matches(r.globs, file)) continue;
      const at = hunks(patch ?? "").flatMap((h) => h.lines.filter((l) => l.added && !COMMENT.test(l.text) && rx(r.re).test(l.text) && (!r.unless || !rx(r.unless).test(l.text))));
      if (at.length) out.push(`${r.id}: ${file}:${at.map((l) => l.n).join(",")} ${at[0].text.trim().slice(0, 100)} (${r.why}; ${r.fix})`);
    }
  }
  return out;
}

const lines = (body) =>
  (body || "")
    .replace(/^\uFEFF/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/);
const firstLine = (body) =>
  lines(body)
    .find((l) => l.trim() !== "")
    ?.trim() ?? "";
const cells = (row) =>
  row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

function sections(body) {
  const out = new Map();
  let cur = null;
  for (const raw of lines(body)) {
    const l = raw.trim();
    if (l.startsWith("### ")) out.set((cur = l), []);
    else if (l.startsWith("## ")) cur = null;
    else if (cur && l !== "") out.get(cur).push(l);
  }
  return out;
}


/** 估算表: 每项指标一行, "增加" 那一列要写数字 (没有就写 0)。 */
function checkEstimate(rows) {
  const table = rows.filter((l) => l.startsWith("|"));
  const col = table.length ? cells(table[0]).findIndex((c) => c.includes(ADD_COL)) : -1;
  if (col < 0) return [`"${EST_SECTION}" 要有一张表, 表头有一列写 "${ADD_COL}" (本 PR 每天增加多少)`];
  const errs = [];
  for (const m of RULES.metrics) {
    const row = table.find((r) => cells(r)[0]?.includes(metricLabel(m)));
    const cell = row ? (cells(row)[col] ?? "") : "";
    if (!row) errs.push(`估算表缺 "${m.name}" 一行`);
    else if (!/\d/.test(cell) || cell.includes(TODO) || cell.includes("?")) errs.push(`估算表 "${m.name}" 的每天增加量要写数字 (不增加写 0)`);
  }
  return errs;
}

/** 最新一条评审: 段落齐, 估算表齐, 被标出的风险都回应了, 披露评审人, 末行结论通过; approved: 仓主批准了当前提交 (白名单机器人的评审才算)。 */
export function checkReview(notes, det, approved = false) {
  const { note, botWaiting } = latestTrusted(notes, MARK, firstLine, { approved });
  const where = det.hits
    .map((h) => h.file)
    .slice(0, 3)
    .join(", ");
  const touched = `碰了 CF 计费面 (${where}${det.hits.length > 3 ? " 等" : ""})`;
  if (!note) return [botWaiting ? `${botHint(MARK)}; ${touched}` : `${touched}, PR 上没有首行为 "${MARK}" 的评论或 review`];
  const secs = sections(note.body);
  const errs = SECTIONS.filter((s) => !secs.get(s)?.length).map((s) => `额度评审缺 "${s}" 或该段为空`);
  if (secs.get(EST_SECTION)?.length) errs.push(...checkEstimate(secs.get(EST_SECTION)));
  const ids = [...new Set(det.flags.map((f) => f.id))];
  const answered = (secs.get(FLAG_SECTION) ?? []).join("\n");
  const miss = ids.filter((id) => !answered.includes(id));
  if (miss.length) errs.push(`"${FLAG_SECTION}" 要逐条回应检测标出的写法: ${miss.join(", ")}`);
  const body = lines(note.body).map((l) => l.trim());
  if (body.some((l) => l.includes(TODO))) errs.push(`额度评审里还有 "${TODO}"`);
  if (!body.some((l) => REVIEWER.test(l))) errs.push(`额度评审要有一行 "评审人: <名字>, 同会话: 是|否"`);
  const verdict = VERDICT.exec(body.filter(Boolean).at(-1) ?? "")?.[1];
  if (!verdict) errs.push(`额度评审最后一行要是 "结论: 通过" 或 "结论: 需改"`);
  else if (verdict !== "通过") errs.push("最新的额度评审结论是需改");
  if (errs.length && botWaiting) errs.push(botHint(MARK));
  return errs;
}

/** 纯规则: 输入 PR 的改动文件 (带补丁), PR 上的评论和 review, 仓主是否批准了当前提交。 */
export function evaluate({ files, prNotes, approved = false }) {
  const det = detect(files);
  const problems = [...det.blocks, ...(det.triggered ? checkReview(prNotes, det, approved) : [])];
  return { ok: problems.length === 0, ...det, problems };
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

const note = (c, at) => ({ body: c.body || "", association: c.author_association, login: loginOf(c), at });

async function judge(number) {
  const pr = await gh(`/repos/${REPO}/pulls/${number}`);
  if (!pr) throw new Error(`#${number} 不是 PR`);
  const files = (await all(`/repos/${REPO}/pulls/${number}/files`)).map((f) => ({ filename: f.filename, patch: f.patch }));
  const comments = await all(`/repos/${REPO}/issues/${number}/comments`);
  const reviews = await all(`/repos/${REPO}/pulls/${number}/reviews`);
  const prNotes = [...comments.map((c) => note(c, c.updated_at)), ...reviews.map((r) => note(r, r.submitted_at))];
  const approved = ownerApprovedHead(reviews, pr.head?.sha);
  return { pr, verdict: evaluate({ files, prNotes, approved }) };
}

function report(label, { ok, triggered, hits, flags, problems }) {
  const verdict = ok === null ? "" : ok ? ", 通过" : ", 不通过";
  console.log(`${label}: ${triggered ? `碰了 CF 计费面 (${hits.length} 个文件)${verdict}` : "没碰 CF 计费面, 不用评审"}`);
  for (const h of hits) console.log(`  触发 ${h.file}: ${h.why}`);
  for (const f of flags) console.log(`  风险 ${f.id} ${f.file}:${f.lines.join(",")} ${f.text}\n    ${f.why}; 建议: ${f.fix}`);
  for (const p of problems) console.log(`  - ${p}`);
}

async function affectedPrs(name, event) {
  if (name === "workflow_dispatch") return [Number(event.inputs.pr)];
  if (event.pull_request) return [event.pull_request.number];
  return event.issue?.pull_request ? [event.issue.number] : [];
}

async function runEvent() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const run = `${process.env.GITHUB_SERVER_URL}/${REPO}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  for (const number of await affectedPrs(process.env.GITHUB_EVENT_NAME, event)) {
    const { pr, verdict } = await judge(number);
    report(`PR #${number}`, verdict);
    if (pr.state !== "open") continue;
    const description = (verdict.ok ? (verdict.triggered ? "CF 额度评审通过" : "没碰 CF 计费面, 不用评审") : verdict.problems[0]).slice(0, 140);
    await gh(`/repos/${REPO}/statuses/${pr.head.sha}`, {
      method: "POST",
      body: JSON.stringify({ state: verdict.ok ? "success" : "failure", context: CONTEXT, description, target_url: run }),
    });
  }
}

const FIXTURES = new URL("./cf-gate-fixtures/", import.meta.url);
const fixture = (name) => parseDiff(readFileSync(new URL(name, FIXTURES), "utf8"));

/** 一条合格的评审, 供自测改出各种不合格的样子。 */
function sampleReview({ verdict = "通过", flags = "- `sqlite-master` `wake-query`: 改成 pragma_table_info, 迁移先查标记", add = "+0" } = {}) {
  const rows = RULES.metrics.map((m) => `| ${m.name} | 1,000 | ${add} | ${m.quota} | 1% |`);
  return [
    MARK,
    "评审人: oa_2, 同会话: 是",
    "### 基线",
    "2026-12-18 (UTC) 全账号, CF GraphQL",
    "### 估算",
    "| 指标 | 现在每天 | 本 PR 每天增加 | 免费额度 | 合入后占比 |",
    "|---|---|---|---|---|",
    ...rows,
    "### 最费路径",
    "- 每次唤醒读 2 行 × 1 万次唤醒",
    "### 缓解",
    "- 迁移只跑一次",
    FLAG_SECTION,
    flags,
    `结论: ${verdict}`,
  ].join("\n");
}

function selfTest() {
  const at = (m) => `2026-12-19T00:0${m}:00Z`;
  const ok = (body, association = "OWNER", m = 1) => ({ body, association, at: at(m) });
  const run = (name) => detect(fixture(name));
  const ids = (d) => [...new Set(d.flags.map((f) => f.id))].sort().join(",");
  const checks = [];
  const expect = (name, got, want) => checks.push([name, JSON.stringify(got) === JSON.stringify(want), got, want]);
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".diff"));
  expect("夹具都在", files.length >= 6, true);

  expect("只改文档, 测试, 提示词正文: 跳过", run("docs-only.diff").triggered, false);
  expect("只改界面不打服务端: 跳过", run("web-ui-only.diff").triggered, false);
  const w701 = run("wake-migration-701.diff");
  expect("#701 式唤醒迁移: 触发", w701.triggered, true);
  expect("#701 式唤醒迁移: 标出扫 sqlite_master 与唤醒查询", ids(w701), "full-scan,sqlite-master,wake-query");
  expect("#701 标出的行号是新文件行号", w701.flags.find((f) => f.id === "sqlite-master")?.lines, [27]);
  const f765 = run("fix-765.diff");
  expect("#765 修复: 改了服务端仍触发", f765.triggered, true);
  expect(
    "#765 修复: 注释里提到 sqlite_master 不算",
    f765.flags.some((f) => f.id === "sqlite-master"),
    false,
  );
  const poll = run("web-poll.diff");
  expect("Web 加 setInterval 轮询: 触发", poll.triggered, true);
  expect("Web 加 setInterval 轮询: 标出轮询", ids(poll), "interval-poll");
  expect("插件界面加 everySec 定时重取: 标出 (#1189)", ids(run("plugin-view-poll.diff")), "view-poll");
  expect("安卓断线立刻重连: 标出没退避", ids(run("android-reconnect.diff")), "reconnect-no-backoff");
  expect("安卓断线重连带退避: 不标", ids(run("android-reconnect-backoff.diff")), "");
  expect("wrangler 新 cron: 触发并标出", ids(run("wrangler-cron.diff")), "cron");

  const files701 = fixture("wake-migration-701.diff");
  const judge = (notes, fs = files701) => evaluate({ files: fs, prNotes: notes }).problems;
  const flags701 = "- `sqlite-master` `wake-query` `full-scan`: 改成 pragma_table_info, 迁移先查标记";
  expect("没碰计费面不要评审", judge([], fixture("docs-only.diff")), []);
  expect("碰了没有评审拦下", judge([]).length > 0, true);
  expect("合格评审通过", judge([ok(sampleReview({ flags: flags701 }))]), []);
  expect("结论需改拦下", judge([ok(sampleReview({ flags: flags701, verdict: "需改" }))]), ["最新的额度评审结论是需改"]);
  expect("风险没逐条回应拦下", judge([ok(sampleReview())]).length, 1);
  expect("增加量没填拦下", judge([ok(sampleReview({ flags: flags701, add: TODO }))]).length > 0, true);
  expect("增加量写 无 拦下", judge([ok(sampleReview({ flags: flags701, add: "无" }))]).length, RULES.metrics.length);
  expect("缺一项指标拦下", judge([ok(sampleReview({ flags: flags701 }).replace(/\| KV 读取 .*\n/, ""))]), ['估算表缺 "KV 读取" 一行']);
  expect("没披露评审人拦下", judge([ok(sampleReview({ flags: flags701 }).replace("评审人: oa_2, 同会话: 是\n", ""))]).length, 1);
  expect("缺最费路径拦下", judge([ok(sampleReview({ flags: flags701 }).replace("- 每次唤醒读 2 行 × 1 万次唤醒\n", ""))]).length, 1);
  expect("结论不是最后一行拦下", judge([ok(`${sampleReview({ flags: flags701 })}\n补充`)]).length, 1);
  expect("路人写的评审不算", judge([ok(sampleReview({ flags: flags701 }), "NONE")]).length, 1);
  expect("首行不是标记不算", judge([ok(`说明\n${sampleReview({ flags: flags701 })}`)]).length, 1);
  expect("最新一条说了算", judge([ok(sampleReview({ flags: flags701 })), ok(sampleReview({ flags: flags701, verdict: "需改" }), "OWNER", 2)]).length, 1);
  expect("改了再评通过", judge([ok(sampleReview({ flags: flags701, verdict: "需改" })), ok(sampleReview({ flags: flags701 }), "OWNER", 2)]), []);

  const ov = fixture("overview-hub-call.diff");
  expect("总览里加 Hub 请求: 硬拦, 合格评审也不放", evaluate({ files: ov, prNotes: [ok(sampleReview({ flags: "- `interval-poll` `fetch`: 无" }))] }).problems.some((p) => p.startsWith("overview-hub-call: client/web/src/ui/overview/BotBoard.tsx:")), true);
  expect("总览换令牌那一行不拦", forbidden(fixture("overview-token-ok.diff")), []);

  // 白名单机器人的评审 (#2328): 仓主对当前提交 Approve 才算; approved 由 gate-trust 的 ownerApprovedHead 算出
  const head = "h2";
  const approvedBy = (state, sha = head, association = "OWNER") => ownerApprovedHead([{ state, commit_id: sha, author_association: association, submitted_at: at(3), user: { login: "HengXin666" } }], head);
  const botNote = (login = "lolisuperagent[bot]") => ({ ...ok(sampleReview({ flags: flags701 }), "CONTRIBUTOR"), login });
  const judgeBot = (approved, n = botNote()) => evaluate({ files: files701, prNotes: [n], approved }).problems;
  expect("机器人评审 + 仓主批准当前提交: 通过", judgeBot(approvedBy("APPROVED")), []);
  expect("机器人评审没批准: 拦下并提示", judgeBot(false), [`${botHint(MARK)}; 碰了 CF 计费面 (server/src/hxoa/mapping.ts)`]);
  expect("机器人评审, 批准的是旧提交: 拦下", judgeBot(approvedBy("APPROVED", "h1")).length, 1);
  expect("机器人评审, 批准者不是仓主: 拦下", judgeBot(approvedBy("APPROVED", head, "COLLABORATOR")).length, 1);
  expect("非白名单机器人评审 + 仓主批准: 拦下", judgeBot(true, botNote("other-agent[bot]")).length, 1);
  expect("机器人评审结论需改, 批准了也拦", evaluate({ files: files701, prNotes: [{ ...botNote(), body: sampleReview({ flags: flags701, verdict: "需改" }) }], approved: true }).problems, ["最新的额度评审结论是需改"]);
  const trust = trustCases();
  expect(`gate-trust 纯函数 ${trust.total} 条`, trust.failed, []);

  const failed = checks.filter(([, pass]) => !pass);
  for (const [name, , got, want] of failed) console.error(`失败: ${name}, 期望 ${JSON.stringify(want)}, 实际 ${JSON.stringify(got)}`);
  if (failed.length) process.exit(1);
  console.log(`cf-gate 自测 ${checks.length} 条通过`);
}

async function main() {
  const [arg, value] = process.argv.slice(2);
  if (arg === "--self-test") selfTest();
  else if (arg === "--diff") report("本地 diff", { ok: null, ...detect(parseDiff(readFileSync(value === "-" || !value ? 0 : value, "utf8"))), problems: [] });
  else if (arg === "--pr") {
    const { verdict } = await judge(Number(value));
    report(`PR #${value}`, verdict);
    process.exit(verdict.ok ? 0 : 1);
  } else if (arg === "--lint") {
    // 发评论前自查: 按这份 diff 的检测结果 (不给 diff 时按碰了且没有风险标记) 核评审草稿
    const det = process.argv[4] ? detect(parseDiff(readFileSync(process.argv[4], "utf8"))) : { triggered: true, hits: [], flags: [] };
    const problems = checkReview([{ body: readFileSync(value, "utf8"), association: "OWNER", at: new Date().toISOString() }], det);
    report("评审草稿", { ...det, triggered: true, ok: problems.length === 0, problems });
    process.exit(problems.length ? 1 : 0);
  } else if (arg === "--event") await runEvent();
  else {
    console.error("用法: node tools/cf-gate.mjs --self-test | --diff <文件|-> | --lint <评审> [diff] | --pr <N> | --event");
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
