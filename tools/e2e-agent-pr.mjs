// PR 列表 / 详情 / 合并 / 评审 / 签出 (对齐 t3code PullRequestsPage): 用假 gh (PATH 里的脚本) 看参数与解析
// 用法: node tools/e2e-agent-pr.mjs   (不需要服务端与网络; Windows 上跳过)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSummary, prHx } from "./probe-agent-pr.mjs";
import { hostLoad } from "./probe-agent-load.mjs";

if (process.platform === "win32") {
  console.log("Windows 上跳过 (假 gh 是 sh 脚本)");
  process.exit(0);
}
let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const fails = (p) => p.then(() => "", (e) => e.message);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agpr-"));
const log = path.join(dir, "args.log");
const pr = { number: 7, title: "加功能", author: { login: "hx" }, headRefName: "feat", baseRefName: "main", state: "OPEN", isDraft: false, updatedAt: "2026-12-01T10:00:00Z", url: "https://x/pull/7", reviewDecision: "APPROVED", additions: 3, deletions: 1, statusCheckRollup: [{ conclusion: "SUCCESS", name: "a" }, { conclusion: "FAILURE", name: "b" }, { status: "IN_PROGRESS", name: "c" }, { context: "d", state: "SUCCESS" }] };
const view = { ...pr, body: "说明", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviews: [{ author: { login: "a" }, state: "APPROVED", body: "", submittedAt: "2026-12-01T11:00:00Z" }], comments: [], files: [{ path: "x.ts", additions: 3, deletions: 1 }], commits: [{}, {}] };
fs.writeFileSync(path.join(dir, "list.json"), JSON.stringify([pr]));
fs.writeFileSync(path.join(dir, "view.json"), JSON.stringify(view));
// 假 gh: 记下参数; pr list / pr view 吐 JSON, 其余成功; pr checkout 99 失败
fs.writeFileSync(
  path.join(dir, "gh"),
  `#!/bin/sh\necho "$*" >> "${log}"\ncase "$2" in\n  list) cat "${dir}/list.json" ;;\n  view) cat "${dir}/view.json" ;;\n  checkout) [ "$3" = 99 ] && { echo "有未提交的改动" >&2; exit 1; } ;;\nesac\nexit 0\n`,
  { mode: 0o755 },
);
process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
const cwd = dir;
const last = () => fs.readFileSync(log, "utf8").trim().split("\n").pop();

const s = checkSummary(pr.statusCheckRollup);
check("检查汇总: 通过 2 失败 1 进行中 1", s.pass === 2 && s.fail === 1 && s.pending === 1, JSON.stringify(s));
const l = await prHx(cwd, "pr/list", { state: "bogus", search: " feat " });
check("pr/list 解析并精简", l.list[0]?.number === 7 && l.list[0].author === "hx" && l.list[0].head === "feat" && l.list[0].checks.fail === 1, JSON.stringify(l));
check("状态不认识时用 open, 搜索带上", /--state open/.test(last()) && /--search feat/.test(last()), last());
const v = await prHx(cwd, "pr/view", { number: 7 });
check("pr/view 带检查明细, 评审, 文件, 提交数", v.runs.length === 4 && v.reviews[0]?.author === "a" && v.files[0]?.add === 3 && v.commits === 2 && v.body === "说明", JSON.stringify(v));
check("PR 号不对时拒绝", /需要 PR 号/.test(await fails(prHx(cwd, "pr/view", { number: "1; rm" }))));
await prHx(cwd, "pr/merge", { number: 7, method: "squash", deleteBranch: true });
check("合并: 方式与删分支", last() === "pr merge 7 --squash --delete-branch", last());
await prHx(cwd, "pr/merge", { number: 7, method: "--admin" });
check("不认识的合并方式退回 merge", last() === "pr merge 7 --merge", last());
check("评论要写内容", /要写内容/.test(await fails(prHx(cwd, "pr/review", { number: 7, event: "comment", body: " " }))));
await prHx(cwd, "pr/review", { number: 7, event: "approve" });
check("批准可以不写内容", last() === "pr review 7 --approve", last());
check("签出失败把 gh 的原因带回", /未提交的改动/.test(await fails(prHx(cwd, "pr/checkout", { number: 99 }))));
// 主机负载 (host/load): 比例都在 0..1, 第二次按两次之间的 CPU 时间算
const l1 = hostLoad();
const l2 = hostLoad();
const inRange = (x) => x.cpu >= 0 && x.cpu <= 1 && x.mem > 0 && x.mem <= 1 && x.cpus > 0 && x.memTotal > 0;
check("host/load: CPU / 内存比例与核数", inRange(l1) && inRange(l2), JSON.stringify(l2));
console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
process.exit(failures.length ? 1 : 0);
