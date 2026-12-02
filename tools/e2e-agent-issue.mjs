// Issue 列表 / 详情 / 评论 / 状态 / 标签与指派 / 新建 (对齐 t3code IssuesPage): 用假 gh (PATH 里的脚本) 看参数与解析
// 用法: node tools/e2e-agent-issue.mjs   (不需要服务端与网络; Windows 上跳过)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { issueCwd, issueHx, listArgs } from "./probe-agent-issue.mjs";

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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agissue-"));
const log = path.join(dir, "args.log");
const AT = "2026-12-01T10:00:00Z";
const issue = { number: 9, title: "修 bug", author: { login: "hx" }, state: "CLOSED", stateReason: "NOT_PLANNED", labels: [{ name: "bug", color: "D73A4A", description: "出错" }, { name: "x", color: "zz" }], assignees: [{ login: "oa_3" }], comments: [{}, {}], updatedAt: AT, createdAt: AT, url: "https://x/issues/9" };
const view = { ...issue, body: "正文", milestone: { title: "v2" }, comments: [{ author: { login: "a" }, body: "好", createdAt: AT }] };
fs.writeFileSync(path.join(dir, "list.json"), JSON.stringify([issue]));
fs.writeFileSync(path.join(dir, "view.json"), JSON.stringify(view));
// 假 gh: 记下参数; issue list / view 吐 JSON, issue create 吐网址, 其余成功
fs.writeFileSync(
  path.join(dir, "gh"),
  `#!/bin/sh\necho "$*" >> "${log}"\ncase "$1 $2" in\n  "issue list") cat "${dir}/list.json" ;;\n  "issue view") cat "${dir}/view.json" ;;\n  "issue create") echo "https://x/issues/10" ;;\n  "label list") echo '[{"name":"bug","color":"d73a4a","description":""}]' ;;\n  "api repos/{owner}/{repo}/assignees?per_page=100") echo '[{"login":"hx"}]' ;;\n  "repo view") echo '{"nameWithOwner":"o/r","url":"https://x","hasIssuesEnabled":true}' ;;\nesac\nexit 0\n`,
  { mode: 0o755 },
);
process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
const cwd = dir;
const last = () => fs.readFileSync(log, "utf8").trim().split("\n").pop();

const a = listArgs({ state: "bogus", involve: "assigned", labels: ["bug", "ui"], sort: "created", search: " 头像 " });
const s = a.join(" ");
check("列表参数: 状态默认 open, 指派给我, 标签, 排序进搜索", s.includes("--state open") && s.includes("--assignee @me") && s.includes("--label bug --label ui") && s.endsWith("--search 头像 sort:created-desc"), s);
check("标签名以 - 开头时拒绝", /名字不对/.test(await fails(Promise.resolve().then(() => listArgs({ labels: ["--x"] })))));
const l = await issueHx(cwd, "issue/list", {});
const r = l.list[0];
check("issue/list 解析: 状态, 原因, 标签色小写, 坏色清空, 评论数", r?.open === false && r.reason === "not_planned" && r.labels[0].color === "d73a4a" && r.labels[1].color === "" && r.comments === 2 && r.assignees[0] === "oa_3", JSON.stringify(r));
const v = await issueHx(cwd, "issue/view", { number: 9 });
check("issue/view 带正文, 里程碑, 评论串", v.body === "正文" && v.milestone === "v2" && v.thread[0]?.author === "a" && v.thread[0].at > 0, JSON.stringify(v));
check("issue 号不对时拒绝", /需要 issue 号/.test(await fails(issueHx(cwd, "issue/view", { number: "1; rm" }))));
await issueHx(cwd, "issue/state", { number: 9, open: false, reason: "not_planned" });
check("关闭: 不打算做", last() === "issue close 9 --reason not planned", last());
await issueHx(cwd, "issue/state", { number: 9, open: true });
check("重新打开", last() === "issue reopen 9", last());
await issueHx(cwd, "issue/edit", { number: 9, title: " 新标题 ", addLabels: ["bug"], removeAssignees: ["oa_3"] });
check("改标题, 加标签, 去指派", last() === "issue edit 9 --title 新标题 --add-label bug --remove-assignee oa_3", last());
check("标签名带逗号时拒绝", /名字不对/.test(await fails(issueHx(cwd, "issue/edit", { number: 9, addLabels: ["a,b"] }))));
check("评论不能为空", /不能为空/.test(await fails(issueHx(cwd, "issue/comment", { number: 9, body: " " }))));
const made = await issueHx(cwd, "issue/create", { title: "新的", body: "b" });
check("新建拿到号", made.number === 10, JSON.stringify(made));
check("标签表与可指派的人", (await issueHx(cwd, "issue/labels")).labels[0]?.name === "bug" && (await issueHx(cwd, "issue/people")).people[0] === "hx");
check("仓库信息", (await issueHx(cwd, "issue/repo")).repo === "o/r");
check("项目目录要是已有的绝对路径", /需要项目目录/.test(await fails(Promise.resolve().then(() => issueCwd({ cwd: "rel/x" })))) && issueCwd({ cwd: dir }) === dir);

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} 通过, ${failures.length} 失败`);
process.exit(failures.length ? 1 : 0);
