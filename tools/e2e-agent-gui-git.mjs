// Agent GUI 探针 git 写操作与终端 (#126): 本地裸仓库当远端, 假 gh, 真 PTY
// 用法: node tools/e2e-agent-gui-git.mjs   (不需要服务端与网络; 终端要 python3)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleHx } from "./probe-agent-api.mjs";
import { editorOpen, gitBranches, gitCheckout, gitCommit, gitPr, gitPull, gitPush, TXT_NO_REMOTE } from "./probe-agent-git.mjs";
import { gitStatus } from "./probe-agent-hx.mjs";
import { createAgentTerms, TXT_SHELL_OFF } from "./probe-agent-term.mjs";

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

// 假 gh: pr view 说没有, pr create 打印地址
function fakeGh() {
  const bin = tmp("agui-bin-");
  fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh\nif [ "$2" = "view" ]; then echo "no pull requests found" >&2; exit 1; fi\necho "${PR_URL}"\n`, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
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
  fakeGh();
  fs.writeFileSync(path.join(cwd, "b.txt"), "b\n");
  await gitCommit(cwd, { message: "加 b" });
  const pr = await gitPr(cwd, { title: "加 b", body: "说明" });
  check("git/pr: 没上游先推再建", pr.url === PR_URL && !pr.existing && (await gitStatus(cwd)).upstream === `origin/${FEAT}`, JSON.stringify(pr));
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

const cwd = await git();
await term(cwd);
console.log(`\n${pass} 项通过, ${fail} 项失败`);
process.exit(fail ? 1 : 0);
