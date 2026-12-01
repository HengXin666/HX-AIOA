// worktree 模式 (对齐 t3code envMode): 新会话在新 worktree 里跑, 左栏分支徽标, 删会话时顺带删 worktree
// 用法: node tools/e2e-agent-worktree.mjs   (不需要服务端; 假 ACP Agent, 主仓库是临时 git 仓库)
import { execFileSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgent } from "./probe-agent.mjs";
import { worktreeBases, worktreeCreate, worktreeList, worktreeRemove, worktreeRoot } from "./probe-agent-worktree.mjs";
import { scriptsHx } from "./probe-agent-scripts.mjs";
import { worktreeSweep } from "./probe-agent-wtgc.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOCK = path.join(HERE, "fixtures", "mock-acp-agent.mjs");
const WAIT_MS = 8000;
const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
const UTF8 = "utf8";

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: UTF8, stdio: ["ignore", "pipe", "pipe"] }).trim();
const fails = (p) => p.then(() => "", (e) => e.message);

function repo() {
  const cwd = tmp("agwt-repo-");
  git(cwd, "init", "-q", "-b", "main");
  fs.mkdirSync(path.join(cwd, "pkg"));
  fs.writeFileSync(path.join(cwd, "pkg", "a.txt"), "v1\n");
  git(cwd, "add", "-A");
  git(cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  git(cwd, "branch", "dev");
  return cwd;
}

async function device(name) {
  const keys = await webcrypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const pub = await webcrypto.subtle.exportKey("jwk", keys.publicKey);
  const id = createHash("sha256").update(JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y })).digest("hex").slice(0, 16);
  return { id, name, pub, priv: keys.privateKey };
}

// 最小直连客户端: 应答签名挑战, hx 调用等回包
function client(url, dev) {
  const frames = [];
  let waiters = [];
  let n = 100;
  const ws = new WebSocket(url);
  ws.onmessage = async (e) => {
    const data = JSON.parse(e.data);
    for (const f of Array.isArray(data) ? data : [data]) {
      if (f.t === "challenge") {
        const sig = await webcrypto.subtle.sign(SIGN, dev.priv, new TextEncoder().encode(f.nonce));
        ws.send(JSON.stringify({ t: "hello", device: dev.id, sig: Buffer.from(sig).toString("base64url"), fg: true }));
      }
      frames.push(f);
      waiters = waiters.filter((w) => !w(f));
    }
  };
  const wait = (pred) =>
    frames.find(pred) ??
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("等待超时")), WAIT_MS);
      waiters.push((f) => (pred(f) ? (clearTimeout(t), resolve(f), true) : false));
    });
  return {
    frames,
    wait,
    close: () => ws.close(),
    async hx(m, p) {
      const id = ++n;
      ws.send(JSON.stringify({ t: "hx", id, m, p }));
      const r = await wait((f) => f.t === "hx_res" && f.id === id);
      if (!r.ok) throw new Error(r.err);
      return r.r;
    },
  };
}

async function unit(home) {
  const cwd = repo();
  const b = await worktreeBases(path.join(cwd, "pkg"));
  check("worktree/bases: 仓库根, 当前分支, 分支列表", b.repo === cwd && b.current === "main" && b.branches.some((x) => x.name === "dev"), JSON.stringify(b));
  check("不是仓库的目录说明原因", /不在 git 仓库/.test(await fails(worktreeBases(tmp("agwt-plain-")))));
  const w = await worktreeCreate(home, path.join(cwd, "pkg"), { base: "dev" });
  check("建在 home/worktrees 下, 新分支 aioa/*, 从基分支拉", w.worktree.path.startsWith(worktreeRoot(home)) && /^aioa\/[0-9a-f]{6}$/.test(w.worktree.branch) && w.worktree.base === "dev" && git(w.worktree.path, "rev-parse", "--abbrev-ref", "HEAD") === w.worktree.branch, JSON.stringify(w));
  check("会话 cwd 对应到 worktree 里的子目录", w.cwd === path.join(w.worktree.path, "pkg"), w.cwd);
  check("分支名不对时拒绝", /分支名不对/.test(await fails(worktreeCreate(home, cwd, { branch: "-x" }))));
  check("基分支不能当参数", /基分支不对/.test(await fails(worktreeCreate(home, cwd, { base: "--orphan" }))));
  const l = await worktreeList(home, cwd);
  check("worktree/list 标出我们建的", l.list.some((x) => x.path === w.worktree.path && x.ours) && l.list.some((x) => x.path === cwd && !x.ours), JSON.stringify(l));
  check("不删别人的 worktree", /只能删掉 AIOA/.test(await fails(worktreeRemove(home, { path: cwd, repo: cwd }))));
  fs.writeFileSync(path.join(w.cwd, "a.txt"), "改了\n");
  const dirty = await fails(worktreeRemove(home, w.worktree, { deleteBranch: true }));
  check("有没提交的改动时不删", /没提交的改动/.test(dirty) && fs.existsSync(w.worktree.path), dirty);
  await worktreeRemove(home, w.worktree, { force: true, deleteBranch: true });
  check("force 后删掉目录与分支", !fs.existsSync(w.worktree.path) && !git(cwd, "branch", "--list", w.worktree.branch));
}

// 项目脚本: 按项目存 (worktree 会话归主仓库), package.json 按锁文件给命令, 保存时校验
async function scripts(home) {
  const cwd = repo();
  fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ scripts: { test: "x", build: "y" } }));
  fs.writeFileSync(path.join(cwd, "pnpm-lock.yaml"), "");
  const l = await scriptsHx(home, { cwd: path.join(cwd, "pkg") }, "scripts/list", {});
  check("scripts/list: 项目是仓库根, 起初为空", l.project === cwd && l.scripts.length === 0, JSON.stringify(l));
  const pk = await scriptsHx(home, { cwd }, "scripts/list", {});
  check("package.json 脚本按锁文件用 pnpm", pk.pkg.some((x) => x.cmd === "pnpm run test"), JSON.stringify(pk.pkg));
  const one = [{ id: "t1", name: "测试", cmd: "pnpm test", icon: "test", setup: true }];
  await scriptsHx(home, { cwd }, "scripts/save", { scripts: one });
  const wt = await scriptsHx(home, { cwd: "/nowhere", worktree: { repo: cwd, path: "/nowhere" } }, "scripts/list", {});
  check("worktree 会话读到主仓库的脚本", wt.scripts[0]?.cmd === "pnpm test" && wt.scripts[0].setup === true, JSON.stringify(wt));
  check("命令为空拒绝", /命令/.test(await fails(scriptsHx(home, { cwd }, "scripts/save", { scripts: [{ id: "a", name: "x", cmd: " " }] }))));
  check("id 重复拒绝", /id 不对/.test(await fails(scriptsHx(home, { cwd }, "scripts/save", { scripts: [one[0], one[0]] }))));
}

// 自动清理: 闲够天数 + 分支已并进基分支 + 干净 才删; 设置 off 时只有 now (force) 才删
async function gc(home) {
  const cwd = repo();
  const mk = async (id, updated) => {
    const w = (await worktreeCreate(home, cwd, { base: "main" })).worktree;
    const info = { id, title: id, state: "idle", updated, worktree: w };
    return { id, info, set: (p) => Object.assign(info, p) };
  };
  const old = Date.now() - 10 * 86_400_000;
  const merged = await mk("merged", old);
  const fresh = await mk("fresh", Date.now());
  const ahead = await mk("ahead", old);
  fs.writeFileSync(path.join(ahead.info.worktree.path, "pkg", "b.txt"), "x");
  git(ahead.info.worktree.path, "add", "-A");
  git(ahead.info.worktree.path, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "ahead");
  const dirty = await mk("dirty", old);
  fs.writeFileSync(path.join(dirty.info.worktree.path, "pkg", "a.txt"), "改了");
  const ctx = { store: { home, settings: { worktreeCleanup: "off", worktreeIdleDays: 7 } }, sessions: new Map([merged, fresh, ahead, dirty].map((s) => [s.id, s])) };
  const by = (r) => Object.fromEntries(r.list.map((x) => [x.sid, x]));
  const dry = by(await worktreeSweep(ctx, { dry: true }));
  check("清理预览: 已合并 + 闲够 + 干净 才可清", dry.merged.clean && !dry.fresh.clean && /不到 7 天/.test(dry.fresh.reason) && /还没并进/.test(dry.ahead.reason) && /没提交/.test(dry.dirty.reason), JSON.stringify(dry));
  await worktreeSweep(ctx);
  check("设置 off 时扫描不删", fs.existsSync(merged.info.worktree.path) && !merged.info.worktree.removed);
  ctx.store.settings.worktreeCleanup = "merged";
  const done = by(await worktreeSweep(ctx));
  check("开了之后删掉可清的 worktree 与分支, 会话标 removed", done.merged.removed && !fs.existsSync(merged.info.worktree.path) && merged.info.worktree.removed && !git(cwd, "branch", "--list", merged.info.worktree.branch));
  check("其余的都留着", fs.existsSync(fresh.info.worktree.path) && fs.existsSync(ahead.info.worktree.path) && fs.existsSync(dirty.info.worktree.path));
}

async function main() {
  const home = tmp("agwt-home-");
  await unit(home);
  await scripts(home);
  await gc(home);
  const cwd = repo();
  const agent = await createAgent({ send: () => {}, subject: "pc", listen: "127.0.0.1:0", home, indexMergeMs: 300 });
  const dev = await device("桌面");
  agent.handle({ t: "ag_pair", pid: "p1", device: { id: dev.id, name: dev.name, pub: dev.pub } });
  const A = client(`ws://127.0.0.1:${agent.port}/ws`, dev);
  const ready = await A.wait((f) => f.t === "ready");
  check("ready 的 caps 带 worktree 与 scripts", ready.caps?.worktree === true && ready.caps?.scripts === true);
  await A.hx("instances/save", { id: "mock", name: "假 Agent", kind: "custom", cmd: process.execPath, args: [MOCK] });
  const local = await A.hx("session/create", { instance: "mock", cwd });
  check("本地会话不带 worktree", !local.worktree && local.cwd === cwd);
  const info = await A.hx("session/create", { instance: "mock", cwd, worktree: { base: "dev", branch: "aioa/feat-x" } });
  check("worktree 会话: cwd 在 worktree, 带 worktree 与 branch", info.worktree?.branch === "aioa/feat-x" && info.cwd === info.worktree.path && info.branch === "aioa/feat-x" && fs.existsSync(info.cwd), JSON.stringify(info));
  const st = await A.hx("git/status", { sid: info.id });
  check("git 操作落在 worktree (分支是新分支)", st.branch === "aioa/feat-x", JSON.stringify(st));
  const br = await A.wait((f) => f.t === "session" && f.info.id === local.id && f.info.branch === "main");
  check("本地会话也上报分支 (左栏徽标)", !!br);
  fs.writeFileSync(path.join(info.cwd, "new.txt"), "x\n");
  const dirty = await fails(A.hx("session/delete", { sid: info.id, worktree: { deleteBranch: true } }));
  check("worktree 有改动: 删会话报错, 会话还在", /没提交的改动/.test(dirty) && (await A.hx("worktree/list", { sid: info.id })).list.some((x) => x.path === info.worktree.path), dirty);
  await A.hx("session/delete", { sid: info.id, worktree: { force: true, deleteBranch: true } });
  check("勾了丢改动: 会话与 worktree, 分支都删掉", !fs.existsSync(info.worktree.path) && !git(cwd, "branch", "--list", "aioa/feat-x"));
  const bad = await fails(A.hx("session/create", { instance: "mock", cwd: tmp("agwt-plain-"), worktree: {} }));
  check("非仓库目录开 worktree 会话报原因", /不在 git 仓库/.test(bad), bad);
  A.close();
  await agent.close?.();
  console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
