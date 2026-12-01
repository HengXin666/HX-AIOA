// Agent GUI 探针 git 写操作与终端 (#126): 本地裸仓库当远端, 假 gh, 真 PTY
// 用法: node tools/e2e-agent-gui-git.mjs   (不需要服务端与网络; 终端要 python3)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleHx } from "./probe-agent-api.mjs";
import { editorOpen, gitBranches, gitChanges, gitCheckout, gitCommit, gitPr, gitPrInfo, gitPull, gitPush, TXT_NO_REMOTE } from "./probe-agent-git.mjs";
import { gitStatus } from "./probe-agent-hx.mjs";
import { createAgentTerms, TXT_SHELL_OFF, TXT_TERM_GONE } from "./probe-agent-term.mjs";

const MAIN = "main";
const FEAT = "feat/tree";
const PR_URL = "https://github.com/x/y/pull/7";
let pass = 0;
let fail = 0;
function check(name, ok, detail = "") {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const rejects = (p) => p.then(() => "", (e) => e.message || "err");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function repo() {
  const remote = tmp("agui-remote-");
  const dir = tmp("agui-git-");
  const g = (cwd, ...a) => execFileSync("git", a, { cwd, stdio: "ignore" });
  g(remote, "init", "-q", "--bare", "-b", MAIN);
  g(dir, "init", "-q", "-b", MAIN);
  g(dir, "config", "user.email", "e2e@x");
  g(dir, "config", "user.name", "e2e");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  g(dir, "add", ".");
  g(dir, "commit", "-q", "-m", "init");
  g(dir, "remote", "add", "origin", remote);
  g(dir, "push", "-q", "-u", "origin", MAIN);
  return dir;
}

// 假 gh: create 前 pr view 说没有, create 打印地址并记下参数, 之后 view 返回这个 PR
let ghArgs = "";
function fakeGh() {
  const bin = tmp("agui-bin-");
  const made = path.join(bin, "made");
  fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\nif [ "$2" = "view" ]; then [ -f ${made} ] && { echo '{"number":7,"url":"${PR_URL}","state":"OPEN","title":"t","isDraft":true,"baseRefName":"main"}'; exit 0; }; echo "no pull requests found" >&2; exit 1; fi\necho "$@" > ${made}\necho "${PR_URL}"\n`, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  return () => (fs.existsSync(made) ? fs.readFileSync(made, "utf8") : "");
}

async function git() {
  const cwd = repo();
  fs.writeFileSync(path.join(cwd, "a.txt"), "one\ntwo\n");
  check("提交说明不能为空", (await rejects(gitCommit(cwd, { message: " " }))).includes("不能为空"));
  const c = await gitCommit(cwd, { message: "改 a" });
  check("git/commit (全部暂存)", c.subject === "改 a" && /^[0-9a-f]{40}$/.test(c.sha), JSON.stringify(c));
  check("没有改动时报错", (await rejects(gitCommit(cwd, { message: "x" }))).includes("没有要提交"));
  const st = await gitStatus(cwd);
  check("git/status 带上游与领先数", st.upstream === "origin/main" && st.ahead === 1 && st.behind === 0, JSON.stringify(st));
  check("git/status 带远端个数", st.remotes === 1, JSON.stringify(st));
  // 没有任何远端的仓库: remotes 0, 推送报 "没有远端" (网页据此禁用推送 / 建 PR)
  const lone = tmp("agui-lone-");
  execFileSync("git", ["init", "-q", "-b", MAIN], { cwd: lone, stdio: "ignore" });
  check("git/status 无远端时 remotes 0", (await gitStatus(lone)).remotes === 0);
  execFileSync("git", ["-c", "user.email=e@x", "-c", "user.name=e", "commit", "-q", "--allow-empty", "-m", "i"], { cwd: lone, stdio: "ignore" });
  check("无远端时推送报没有远端", (await rejects(gitPush(lone))) === TXT_NO_REMOTE);
  const pu = await gitPush(cwd);
  check("git/push", pu.branch === MAIN && (await gitStatus(cwd)).ahead === 0, JSON.stringify(pu));
  check("git/pull (只快进)", typeof (await gitPull(cwd)).log === "string");
  check("非法分支名拒绝", (await rejects(gitCheckout(cwd, { branch: "-rf", create: true }))).includes("分支名不对"));
  check("非法分支名拒绝 (git 规则)", (await rejects(gitCheckout(cwd, { branch: "a..b", create: true }))).includes("分支名不对"));
  const co = await gitCheckout(cwd, { branch: FEAT, create: true });
  check("git/checkout 新建", co.current === FEAT, JSON.stringify(co));
  const br = await gitBranches(cwd);
  check("git/branches 含本地与远端", br.branches.some((b) => b.name === MAIN && !b.remote && b.upstream === "origin/main") && br.branches.some((b) => b.name === "origin/main" && b.remote), JSON.stringify(br));
  const made = fakeGh();
  fs.writeFileSync(path.join(cwd, "b.txt"), "b\n");
  await gitCommit(cwd, { message: "加 b" });
  await changes(cwd);
  const info = await gitPrInfo(cwd);
  check("git/prinfo: 基分支与提交, 还没有 PR", info.branch === FEAT && info.base === "origin/main" && info.commits.length === 1 && info.commits[0].subject === "加 b" && info.gh && info.pr === null, JSON.stringify(info));
  const pr = await gitPr(cwd, { title: "加 b", body: "说明", base: "origin/main", draft: true });
  check("git/pr: 没上游先推再建", pr.url === PR_URL && !pr.existing && (await gitStatus(cwd)).upstream === `origin/${FEAT}`, JSON.stringify(pr));
  check("git/pr: 基分支去掉 origin/, 草稿", made().includes("--base main") && made().includes("--draft"), made());
  const after = await gitPrInfo(cwd);
  check("git/prinfo: 建好后带 PR 状态", after.pr?.number === 7 && after.pr.state === "OPEN" && after.pr.draft === true && after.pr.url === PR_URL, JSON.stringify(after.pr));
  await gitCheckout(cwd, { branch: MAIN });
  check("git/checkout 切回", (await gitBranches(cwd)).current === MAIN);
  process.env.AIOA_EDITOR = "true";
  check("editor/open", (await editorOpen(cwd)).editor === "true");
  // hx 分派: 会话 cwd 下执行, 结果走 hx_res
  const out = [];
  await handleHx({ sess: () => ({ info: { cwd } }) }, { push: (f) => out.push(f) }, { id: 3, m: "git/branches", p: { sid: "s" } });
  check("hx git/branches", out[0]?.t === "hx_res" && out[0].ok && out[0].r.current === MAIN, JSON.stringify(out[0]));
  return cwd;
}

// 改动面板范围: 未提交 (含未跟踪, 可忽略空白), 本分支相对基分支 (含未提交)
async function changes(cwd) {
  fs.writeFileSync(path.join(cwd, "a.txt"), "one\n  two\n");
  fs.writeFileSync(path.join(cwd, "new.txt"), "n\n");
  const un = await gitChanges(cwd, { scope: "unstaged" });
  check("git/changes 未提交: 改动加未跟踪", un.scope === "unstaged" && un.diff.includes("diff --git a/a.txt") && un.diff.includes("new file mode") && un.diff.includes("+n") && !un.diff.includes("b.txt"), un.diff);
  const ws = await gitChanges(cwd, { scope: "unstaged", ignoreWhitespace: true });
  check("git/changes 忽略空白", !ws.diff.includes("a.txt") && ws.diff.includes("new.txt"), ws.diff);
  const br = await gitChanges(cwd, { scope: "branch" });
  check("git/changes 本分支: 含已提交的 b 与未提交的", br.base === "origin/main" && br.diff.includes("b/b.txt") && br.diff.includes("b/a.txt") && br.diff.includes("new.txt"), JSON.stringify(br).slice(0, 400));
  check("git/changes 非法基分支拒绝", (await rejects(gitChanges(cwd, { scope: "branch", base: "-x" }))).includes("分支名不对"));
  const out = [];
  await handleHx({ sess: () => ({ info: { cwd } }) }, { push: (f) => out.push(f) }, { id: 4, m: "git/changes", p: { sid: "s", scope: "unstaged" } });
  check("hx git/changes", out[0]?.ok && out[0].r.diff.includes("new.txt"), JSON.stringify(out[0]).slice(0, 200));
  fs.writeFileSync(path.join(cwd, "a.txt"), "one\ntwo\n");
  fs.rmSync(path.join(cwd, "new.txt"));
  // 还没有提交的新仓库也能看未提交
  const fresh = tmp("agui-fresh-");
  execFileSync("git", ["init", "-q", "-b", MAIN], { cwd: fresh, stdio: "ignore" });
  fs.writeFileSync(path.join(fresh, "x.txt"), "x\n");
  check("git/changes 无提交的仓库", (await gitChanges(fresh, { scope: "branch" })).diff.includes("+x"));
}

async function term(cwd) {
  const off = createAgentTerms({ enabled: false });
  check("没开 AIOA_SHELL 时拒绝", (() => { try { off.open({ push() {} }, cwd, {}); return ""; } catch (e) { return e.message; } })() === TXT_SHELL_OFF);
  const t = createAgentTerms({ enabled: true });
  const frames = [];
  const a = { push: (f) => frames.push(f) };
  const b = { push() {} };
  const { tid } = t.open(a, cwd, { cols: 100, rows: 30 });
  check("term/open", /^t/.test(tid));
  check("别的连接不能写", (() => { try { t.write(b, { tid, d: "" }); return ""; } catch (e) { return e.message; } })().includes("不存在"));
  t.resize(a, { tid, cols: 120, rows: 40 });
  t.write(a, { tid, d: Buffer.from("echo hx-$((40+2)); pwd\n").toString("base64") });
  const text = () => frames.filter((f) => f.t === "term" && f.tid === tid).map((f) => Buffer.from(f.d, "base64").toString()).join("");
  for (let i = 0; i < 50 && !text().includes("hx-42"); i++) await sleep(100);
  check("term 输出回到开它的连接, 在会话 cwd", text().includes("hx-42") && text().includes(fs.realpathSync(cwd)), JSON.stringify(text().slice(-200)));
  t.write(a, { tid, d: Buffer.from("exit\n").toString("base64") });
  for (let i = 0; i < 50 && !frames.some((f) => f.t === "term_exit"); i++) await sleep(100);
  check("shell 退出发 term_exit", frames.some((f) => f.t === "term_exit" && f.tid === tid));
  const second = t.open(a, cwd, {});
  t.drop(a);
  check("连接断开关掉它的终端", (() => { try { t.write(a, { tid: second.tid, d: "" }); return ""; } catch (e) { return e.message; } })().includes("不存在"));
}

// 新协议 (term_frame): 与终端页同一套会话, 直连断开只脱离, 同一设备凭凭证接回并补发, 别的设备接不回
async function termFrames(cwd) {
  const t = createAgentTerms({ enabled: true, cwdOf: (asid) => (asid === "s1" ? cwd : (() => { throw new Error("会话不存在: x"); })()) });
  const frames = [];
  const a = { device: "d1", push: (f) => frames.push(f) };
  const a2 = { device: "d1", push: (f) => frames.push(f) };
  const other = { device: "d2", push: (f) => frames.push(f) };
  const of = (sid, type) => frames.filter((x) => x.t === "term_frame" && x.f.sid === sid && x.f.t === type).map((x) => x.f);
  const text = (sid) => of(sid, "term").map((f) => Buffer.from(f.d, "base64").toString()).join("");
  t.frame(a, { t: "term_open", sid: "bad", asid: "nope", cols: 80, rows: 24 });
  check("term_frame 会话不存在时回 term_close", of("bad", "term_close")[0]?.reason?.includes("不存在"));
  t.frame(a, { t: "term_open", sid: "x1", asid: "s1", cols: 100, rows: 30 });
  const ready = of("x1", "term_ready")[0];
  check("term_frame 打开回 term_ready 带恢复凭证", !!ready?.resume && ready.from === 0, JSON.stringify(ready));
  t.frame(a, { t: "term", sid: "x1", d: Buffer.from("echo hx-$((40+2)); pwd\n").toString("base64") });
  for (let i = 0; i < 50 && !text("x1").includes("hx-42"); i++) await sleep(100);
  check("term_frame 输出带序号, 在会话 cwd", text("x1").includes("hx-42") && text("x1").includes(fs.realpathSync(cwd)) && of("x1", "term").every((f) => Number.isInteger(f.seq)));
  t.frame(other, { t: "term", sid: "x1", d: Buffer.from("exit\n").toString("base64") });
  check("别的设备不能写", of("x1", "term_close").some((f) => f.reason === "会话不存在"));
  frames.length = 0;
  t.drop(a);
  t.frame(other, { t: "term_attach", sid: "x1", resume: ready.resume, from: 0 });
  check("别的设备凭凭证也接不回", of("x1", "term_close")[0]?.reason === TXT_TERM_GONE);
  frames.length = 0;
  t.frame(a2, { t: "term_attach", sid: "x1", resume: ready.resume, from: 0, cols: 90, rows: 20 });
  const back = of("x1", "term_ready")[0];
  check("直连断开只脱离, 同一设备接回并从 0 补发", !!back?.resume && back.resume !== ready.resume && text("x1").includes("hx-42"), JSON.stringify(back));
  t.frame(a2, { t: "term_ack", sid: "x1", seq: 1 });
  t.frame(a2, { t: "term_close", sid: "x1" });
  frames.length = 0;
  t.frame(a2, { t: "term_attach", sid: "x1", resume: back.resume, from: 0 });
  check("关掉后接不回", of("x1", "term_close")[0]?.reason === TXT_TERM_GONE);
  const off = createAgentTerms({ enabled: false });
  const got = [];
  off.frame({ device: "d1", push: (f) => got.push(f) }, { t: "term_open", sid: "y", asid: "s1" });
  check("没开 AIOA_SHELL 时 term_frame 也拒绝", got[0]?.f?.reason === TXT_SHELL_OFF);
  t.stop();
}

const cwd = await git();
await term(cwd);
await termFrames(cwd);
console.log(`\n${pass} 项通过, ${fail} 项失败`);
process.exit(fail ? 1 : 0);
