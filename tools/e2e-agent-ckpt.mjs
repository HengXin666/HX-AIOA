// Agent GUI 每轮快照与 "回到这一轮之前" (对齐 t3code checkpoint): 每轮开始前拍快照, ckpt/list 预览, ckpt/revert 还原工作区
// 用法: node tools/e2e-agent-ckpt.mjs   (不需要服务端; 假 ACP Agent, 工作目录是临时 git 仓库)
import { execFileSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgent } from "./probe-agent.mjs";
import { ORCH_ENV_TOKEN, ORCH_ENV_URL, ORCH_TOKEN_HEADER } from "./probe-agent-orch-mcp.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOCK = path.join(HERE, "fixtures", "mock-acp-agent.mjs");
const WAIT_MS = 8000;
const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
const RPC = "2.0";
const PROMPT = "session/prompt";
const NOTE = "_hx/ckpt_revert";
const ALLOW = "allow";
const UTF8 = "utf8";

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const text = (t) => ({ type: "text", text: t });
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: UTF8, stdio: ["ignore", "pipe", "pipe"] });
const read = (cwd, f) => (fs.existsSync(path.join(cwd, f)) ? fs.readFileSync(path.join(cwd, f), UTF8) : null);
const put = (cwd, f, s) => fs.writeFileSync(path.join(cwd, f), s);

async function device(name) {
  const keys = await webcrypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const pub = await webcrypto.subtle.exportKey("jwk", keys.publicKey);
  const id = createHash("sha256").update(JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y })).digest("hex").slice(0, 16);
  return { id, name, pub, priv: keys.privateKey };
}

class Client {
  constructor(url, dev) {
    this.frames = [];
    this.waiters = [];
    this.n = 100;
    this.ws = new WebSocket(url);
    this.ws.onmessage = async (e) => {
      const data = JSON.parse(e.data);
      for (const f of Array.isArray(data) ? data : [data]) {
        if (f.t === "challenge") {
          const sig = await webcrypto.subtle.sign(SIGN, dev.priv, new TextEncoder().encode(f.nonce));
          this.ws.send(JSON.stringify({ t: "hello", device: dev.id, sig: Buffer.from(sig).toString("base64url"), fg: true }));
        }
        this.frames.push(f);
        this.waiters = this.waiters.filter((w) => !w(f));
      }
    };
    this.closed = new Promise((r) => (this.ws.onclose = r));
  }
  wait(pred, from = 0, ms = WAIT_MS) {
    const hit = this.frames.slice(from).find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("等待超时")), ms);
      this.waiters.push((f) => (pred(f) ? (clearTimeout(t), resolve(f), true) : false));
    });
  }
  send(f) {
    this.ws.send(JSON.stringify(f));
  }
  async hx(m, p) {
    const id = ++this.n;
    this.send({ t: "hx", id, m, p });
    const r = await this.wait((f) => f.t === "hx_res" && f.id === id);
    if (!r.ok) throw new Error(r.err);
    return r.r;
  }
  mark() {
    return this.frames.length;
  }
  close() {
    this.ws.close();
    return this.closed;
  }
}

function repo() {
  const cwd = tmp("agck-repo-");
  git(cwd, "init", "-q");
  put(cwd, "a.txt", "v1\n");
  put(cwd, ".gitignore", "ign.log\n");
  git(cwd, "add", "-A");
  git(cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  put(cwd, "u.txt", "u0\n");
  put(cwd, "ign.log", "keep\n");
  return cwd;
}

async function main() {
  const home = tmp("agck-home-");
  const cwd = repo();
  const agent = await createAgent({ send: () => {}, subject: "pc", listen: "127.0.0.1:0", home, indexMergeMs: 300 });
  const dev = await device("桌面");
  agent.handle({ t: "ag_pair", pid: "p1", device: { id: dev.id, name: dev.name, pub: dev.pub } });
  const A = new Client(`ws://127.0.0.1:${agent.port}/ws`, dev);
  await A.wait((f) => f.t === "ready");
  await A.hx("instances/save", { id: "mock", name: "假 Agent", kind: "custom", cmd: process.execPath, args: [MOCK] });
  const sid = (await A.hx("session/create", { instance: "mock", cwd })).id;
  A.send({ t: "attach", sid });

  // 第一轮: 网页发 (acp_out), Agent 写 mock-out.txt; 快照在 Agent 动文件之前
  const staged = "staged.txt";
  put(cwd, staged, "s\n");
  git(cwd, "add", staged);
  let a0 = A.mark();
  A.send({ t: "acp_out", sid, m: { jsonrpc: RPC, id: 1, method: PROMPT, params: { prompt: [text("第一轮 写文件")] } } });
  const echo = await A.wait((f) => f.t === "acp" && f.m.method === PROMPT, a0);
  const req1 = await A.wait((f) => f.t === "perm_req", a0);
  const l1 = await A.hx("ckpt/list", { sid });
  check("git 仓库: 第一轮有快照", l1.git === true && l1.items.length === 1, JSON.stringify(l1));
  check("快照 seq 等于这一轮用户消息的日志序号", l1.items[0]?.seq === echo.seq, `${l1.items[0]?.seq} ${echo.seq}`);
  check("快照提交标题是这条消息", l1.items[0]?.goal === "第一轮 写文件", l1.items[0]?.goal);
  check("拍快照不动用户的暂存区", git(cwd, "diff", "--cached", "--name-only").trim() === staged);
  check("快照引用在 refs/hx-aioa/ckpt/<sid>/<seq>", git(cwd, "for-each-ref", "--format=%(refname)", "refs/hx-aioa").trim() === `refs/hx-aioa/ckpt/${sid}/${echo.seq}`);
  const busy = await A.hx("ckpt/revert", { sid, seq: echo.seq }).catch((e) => e.message);
  check("这一轮进行中拒绝回退", String(busy).includes("还在进行"), String(busy));
  A.send({ t: "perm", sid, rid: req1.rid, option: ALLOW });
  await A.wait((f) => f.t === "session" && f.info.id === sid && f.info.state === "idle", a0);
  check("Agent 写了文件", read(cwd, "mock-out.txt") === "hello");

  // 用户自己也改: 改 a, 删 u, 新增 new
  put(cwd, "a.txt", "v2\n");
  fs.rmSync(path.join(cwd, "u.txt"));
  put(cwd, "new.txt", "n\n");
  const pv = await A.hx("ckpt/list", { sid, seq: echo.seq });
  const st = Object.fromEntries((pv.files ?? []).map((f) => [f.path, f.status]));
  check("预览: 列出回退会改的文件", st["a.txt"] === "M" && st["u.txt"] === "A" && st["new.txt"] === "D" && st["mock-out.txt"] === "D", JSON.stringify(st));
  check("预览: 忽略的文件不在里面", !("ign.log" in st));
  check("预览: 带改动行数", pv.files.find((f) => f.path === "a.txt")?.add === 1 && pv.files.find((f) => f.path === "a.txt")?.del === 1);
  check("预览不改工作区", read(cwd, "a.txt") === "v2\n" && read(cwd, "new.txt") === "n\n");

  // 回退
  a0 = A.mark();
  const r = await A.hx("ckpt/revert", { sid, seq: echo.seq });
  check("回退返回改了的文件", r.files.length === 4, JSON.stringify(r.files));
  check("回退: 改过的文件还原", read(cwd, "a.txt") === "v1\n");
  check("回退: 删掉的未跟踪文件恢复", read(cwd, "u.txt") === "u0\n");
  check("回退: 后来新增的文件删掉", read(cwd, "new.txt") === null && read(cwd, "mock-out.txt") === null);
  check("回退: 忽略的文件不动", read(cwd, "ign.log") === "keep\n");
  check("回退: 暂存的文件内容还在", read(cwd, staged) === "s\n");
  check("回退: 暂存区回到 HEAD, 未跟踪的仍是未跟踪", git(cwd, "diff", "--cached", "--name-only").trim() === "" && git(cwd, "status", "--porcelain").includes("?? u.txt"));
  check("回退前的样子留了 undo 引用", git(cwd, "for-each-ref", "--format=%(refname)", `refs/hx-aioa/ckpt/${sid}/undo`).trim() !== "");
  const note = await A.wait((f) => f.t === "acp" && f.m.method === NOTE, a0);
  check("日志记一行回退 (时间线据此显示)", note.m.params.seq === echo.seq && note.m.params.files === 4 && note.m.params.goal === "第一轮 写文件", JSON.stringify(note.m.params));
  const r2 = await A.hx("ckpt/revert", { sid, seq: echo.seq });
  check("再回退一次: 没有要改的文件", r2.files.length === 0);
  // #2419: 会话里的 ctx listen 收到 resume{session, checkpoint} 经编排端点交来: 先回到该检查点再续跑
  const env = agent._ctx.orch.procEnv(agent._ctx.sessions.get(sid));
  put(cwd, "a.txt", "v3\n");
  const viaCtl = await fetch(env[ORCH_ENV_URL], { method: "POST", headers: { "content-type": "application/json", [ORCH_TOKEN_HEADER]: env[ORCH_ENV_TOKEN] }, body: JSON.stringify({ op: "ctl", ctl: { op: "resume", session: sid, checkpoint: String(echo.seq) } }) }).then((x) => x.json());
  check("ctl resume 带检查点: 工作区回到那一轮之前, 会话续上", viaCtl.ok && viaCtl.r.reverted === echo.seq && read(cwd, "a.txt") === "v1\n" && agent._ctx.sessions.get(sid).live(), JSON.stringify(viaCtl));
  const bad = await A.hx("ckpt/revert", { sid, seq: 999 }).catch((e) => e.message);
  check("没有快照的轮报错", String(bad).includes("没有快照"), String(bad));

  // 第二轮: 探针自己发 (queue/add 空闲直发) 也拍快照
  a0 = A.mark();
  await A.hx("queue/add", { sid, blocks: [text("第二轮")] });
  const req2 = await A.wait((f) => f.t === "perm_req", a0);
  check("探针自己发的一轮也有快照", (await A.hx("ckpt/list", { sid })).items.length === 2);
  A.send({ t: "perm", sid, rid: req2.rid, option: ALLOW });
  await A.wait((f) => f.t === "session" && f.info.id === sid && f.info.state === "idle", a0);

  // 不是 git 仓库: 没有快照, 也不挡这一轮
  const plain = tmp("agck-plain-");
  const sid2 = (await A.hx("session/create", { instance: "mock", cwd: plain })).id;
  A.send({ t: "attach", sid: sid2 });
  a0 = A.mark();
  A.send({ t: "acp_out", sid: sid2, m: { jsonrpc: RPC, id: 2, method: PROMPT, params: { prompt: [text("普通目录")] } } });
  const req3 = await A.wait((f) => f.t === "perm_req" && f.sid === sid2, a0);
  check("非 git 目录: list 回 git:false, 这一轮照常", JSON.stringify(await A.hx("ckpt/list", { sid: sid2 })) === JSON.stringify({ git: false, items: [] }) && !!req3);
  A.send({ t: "perm", sid: sid2, rid: req3.rid, option: ALLOW });

  // 删会话一并删快照引用
  await A.hx("session/delete", { sid });
  let left = "x";
  for (let i = 0; i < 50 && left; i++) {
    left = git(cwd, "for-each-ref", "refs/hx-aioa").trim();
    await new Promise((res) => setTimeout(res, 50));
  }
  check("删会话后快照引用清掉", left === "", left);
  await A.close();
  agent.close();

  console.log(`\n${passed} 通过, ${failures.length} 失败`);
  if (failures.length) {
    console.log(failures.join("\n"));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
