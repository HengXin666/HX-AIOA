// 终端端到端: 添加主机 (带终端) → 探针连上 → 密码换票据 → 开会话执行命令 → 关闭; 再验证没权限的 key 不能开
// 断线接回 (#126): 客户端断开期间的输出, 新连接凭恢复凭证接回后补发, 不丢不重; fs_* 列目录, 上传, 下载; Docker 会话 (#206)
// 用法: AIOA_SERVER=http://127.0.0.1:8799 AIOA_SETUP_CODE=<SETUP_CODE> node tools/e2e-term.mjs
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SERVER = process.env.AIOA_SERVER;
const CODE = process.env.AIOA_SETUP_CODE;
if (!SERVER || !CODE) {
  console.error("需要环境变量 AIOA_SERVER, AIOA_SETUP_CODE");
  process.exit(2);
}
const V1 = "/api/v1";
const POST = "POST";
const OWNER = "termowner";
const PASS = "password-123";
const WAIT_MS = 15_000;
const PROBE = fileURLToPath(new URL("./probe.mjs", import.meta.url));

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(`${name} ${detail}`);
  console.log(`${ok ? "通过" : "失败"}: ${name}`);
}

async function call(method, path, token, body) {
  const res = await fetch(SERVER + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function probe(subject, key, shell) {
  return spawn(process.execPath, [PROBE], {
    env: { ...process.env, AIOA_SERVER: SERVER, AIOA_TOKEN: key, AIOA_SUBJECT: subject, AIOA_SHELL: shell ? "1" : "0" },
    stdio: "ignore",
  });
}

// 一条客户端长连接, 收到的帧排队, waitFor 按条件取
function client(token, device = "e2e-term") {
  const url = new URL("/ws", SERVER.replace(/^http/, "ws"));
  url.searchParams.set("token", token);
  url.searchParams.set("device", device);
  const ws = new WebSocket(url);
  const frames = [];
  const waiters = [];
  ws.onmessage = (e) => {
    if (e.data === "pong") return;
    const f = JSON.parse(e.data);
    frames.push(f);
    for (const w of [...waiters]) if (w.pred(f)) w.done(f);
  };
  const waitFor = (pred) =>
    new Promise((resolve) => {
      const hit = frames.find(pred);
      if (hit) return resolve(hit);
      const w = { pred, done: (f) => (waiters.splice(waiters.indexOf(w), 1), clearTimeout(w.t), resolve(f)) };
      w.t = setTimeout(() => (waiters.splice(waiters.indexOf(w), 1), resolve(null)), WAIT_MS);
      waiters.push(w);
    });
  return { ws, frames, waitFor, open: new Promise((r) => (ws.onopen = r)), send: (f) => ws.send(JSON.stringify(f)) };
}

let r = await call(POST, `${V1}/setup`, null, { code: CODE, name: OWNER, password: PASS, device: { name: "e2e", platform: "e2e" } });
if (r.status !== 200) r = await call(POST, `${V1}/auth/login`, null, { name: OWNER, password: PASS, device: { name: "e2e", platform: "e2e" } });
check("母号登录", r.status === 200, JSON.stringify(r.body));
const access = r.body.access;

r = await call(POST, `${V1}/probes`, access, { name: "Bad Name" });
check("主机名校验", r.status === 400);
r = await call(POST, `${V1}/probes`, access, { name: "e2e-shell", shell: true });
check("添加主机 (带终端)", r.status === 200 && r.body.command.includes("--shell") && r.body.command.includes("install.sh"), JSON.stringify(r.body));
const shellKey = r.body.key;
r = await call(POST, `${V1}/probes`, access, { name: "e2e-plain" });
check("添加主机 (不带终端)", r.status === 200 && !r.body.command.includes("--shell"));
const plainKey = r.body.key;

const c = client(access);
await c.open;
c.send({ t: "watch", subjects: ["e2e-shell", "e2e-plain"] });
// 不带 probe:shell 的 key, 即使探针本地开了终端, 卡片也不显示终端
const procs = [probe("e2e-shell", shellKey, true), probe("e2e-plain", plainKey, true)];
const hosts = await c.waitFor((f) => f.t === "hosts" && f.hosts.filter((h) => h.online).length === 2);
const byName = Object.fromEntries((hosts?.hosts ?? []).map((h) => [h.subject, h]));
check("有权限的主机卡片带 shell", byName["e2e-shell"]?.info.shell === true, JSON.stringify(hosts));
check("没权限的主机卡片不带 shell", byName["e2e-plain"] && !byName["e2e-plain"].info.shell);

r = await call(POST, `${V1}/shell/ticket`, access, { subject: "e2e-shell", password: "wrong-pass" });
check("密码错误拿不到票据", r.status === 403);
r = await call(POST, `${V1}/shell/ticket`, access, { subject: "e2e-plain", password: PASS });
check("没权限的主机拿不到票据", r.status === 409);
r = await call(POST, `${V1}/shell/ticket`, access, { subject: "e2e-shell", password: PASS });
check("密码正确拿到票据", r.status === 200 && typeof r.body.ticket === "string");
const ticket = r.body.ticket;

c.send({ t: "term_open", sid: "bad", subject: "e2e-shell", ticket: `${ticket}x`, cols: 80, rows: 24 });
check("伪造票据被拒", (await c.waitFor((f) => f.t === "term_close" && f.sid === "bad")) !== null);
c.send({ t: "term_open", sid: "s1", subject: "e2e-plain", ticket, cols: 80, rows: 24 });
check("票据不能换主机", (await c.waitFor((f) => f.t === "term_close" && f.sid === "s1")) !== null);

c.send({ t: "term_open", sid: "s2", subject: "e2e-shell", ticket, cols: 100, rows: 30 });
check("会话就绪", (await c.waitFor((f) => f.t === "term_ready" && f.sid === "s2")) !== null);
c.send({ t: "term", sid: "s2", d: Buffer.from("echo hi-$((40+2)); stty size\n").toString("base64") });
const out = () =>
  c.frames
    .filter((f) => f.t === "term" && f.sid === "s2")
    .map((f) => Buffer.from(f.d, "base64").toString())
    .join("");
await c.waitFor((f) => f.t === "term" && out().includes("hi-42") && out().includes("30 100"));
check("执行命令并回显", out().includes("hi-42"), out().slice(-200));
check("初始窗口大小生效", out().includes("30 100"));
c.send({ t: "term_resize", sid: "s2", cols: 120, rows: 40 });
c.send({ t: "term", sid: "s2", d: Buffer.from("stty size\n").toString("base64") });
await c.waitFor(() => out().includes("40 120"));
check("调整窗口大小", out().includes("40 120"));
c.send({ t: "term", sid: "s2", d: Buffer.from("exit\n").toString("base64") });
check("退出 shell 后会话关闭", (await c.waitFor((f) => f.t === "term_close" && f.sid === "s2")) !== null);
c.send({ t: "term", sid: "s2", d: "eA==" });
check("关闭后不能再写", (await c.waitFor((f) => f.t === "term_close" && f.sid === "s2" && f.reason === "会话不存在")) !== null);

// 断线接回: 第一条连接收到一部分输出后断开, 断开期间 shell 继续输出, 第二条连接凭证接回补发
r = await call(POST, `${V1}/shell/ticket`, access, { subject: "e2e-shell", password: PASS });
c.send({ t: "term_open", sid: "s3", subject: "e2e-shell", ticket: r.body.ticket, cols: 80, rows: 24 });
const ready3 = await c.waitFor((f) => f.t === "term_ready" && f.sid === "s3");
check("新会话下发恢复凭证", typeof ready3?.resume === "string" && ready3.from === 0);
const recv = (cl, sid) => cl.frames.filter((f) => f.t === "term" && f.sid === sid);
c.send({ t: "term", sid: "s3", d: Buffer.from("echo mark-$((7*6))\n").toString("base64") });
await c.waitFor(() => recv(c, "s3").some((f) => Buffer.from(f.d, "base64").toString().includes("mark-42")));
const got1 = recv(c, "s3");
const seq1 = got1.reduce((n, f) => Math.max(n, f.seq + Buffer.from(f.d, "base64").length), 0);
check(
  "输出帧带连续的 seq",
  got1.every((f, i) => i === 0 || f.seq === got1[i - 1].seq + Buffer.from(got1[i - 1].d, "base64").length),
);
c.send({ t: "term", sid: "s3", d: Buffer.from("sleep 1; for i in 1 2 3; do echo gap-$((i*100)); done\n").toString("base64") });
await new Promise((res) => setTimeout(res, 200));
c.ws.close();
await new Promise((res) => setTimeout(res, 2500));
const c2 = client(access, "e2e-term-2");
await c2.open;
c2.send({ t: "term_attach", sid: "s3", subject: "e2e-shell", resume: "wrong", from: seq1 });
check("错误凭证不能接回", (await c2.waitFor((f) => f.t === "term_close" && f.sid === "s3")) !== null);
// 错误凭证只拒这一次, 会话还在: 用对的凭证接回 (Hub 侧已清掉这个连接的登记, 再发一次 attach)
c2.frames.length = 0;
c2.send({ t: "term_attach", sid: "s3", subject: "e2e-shell", resume: ready3.resume, from: seq1 });
const back = await c2.waitFor((f) => f.t === "term_ready" && f.sid === "s3");
check("凭证接回成功并换新凭证", back !== null && back.from === seq1 && back.resume && back.resume !== ready3.resume, JSON.stringify(back));
await c2.waitFor(() =>
  recv(c2, "s3")
    .map((f) => Buffer.from(f.d, "base64").toString())
    .join("")
    .includes("gap-300"),
);
const got2 = recv(c2, "s3");
const all = [...got1, ...got2].map((f) => Buffer.from(f.d, "base64").toString()).join("");
check("接回补发从断开处开始", got2[0]?.seq === seq1, `${got2[0]?.seq} vs ${seq1}`);
check(
  "断开期间的输出不丢不重",
  ["gap-100", "gap-200", "gap-300", "mark-42"].every((m) => all.split(m).length === 2),
  all.slice(-300),
);
c2.send({ t: "term_ack", sid: "s3", seq: seq1 + got2.reduce((n, f) => n + Buffer.from(f.d, "base64").length, 0) });

// 文件: 列 home, 上传两块, 下载回来比对
c2.send({ t: "fs_list", sid: "s3", id: "l1", path: "~" });
const list = await c2.waitFor((f) => f.t === "fs_res" && f.id === "l1");
check("fs_list 列出 home", Array.isArray(list?.entries) && typeof list.path === "string", JSON.stringify(list).slice(0, 200));
const body = Buffer.from("第一块-".repeat(5000) + "end");
const dest = `/tmp/hx-e2e-term-${Date.now()}.txt`;
c2.send({ t: "fs_write", sid: "s3", id: "u1", path: dest, size: body.length, fresh: true });
check("fs_write 打开", (await c2.waitFor((f) => f.t === "fs_res" && f.id === "u1"))?.off === 0);
for (let off = 0; off < body.length; off += 32768) c2.send({ t: "fs_data", sid: "s3", id: "u1", off, d: body.subarray(off, off + 32768).toString("base64") });
await c2.waitFor((f) => f.t === "fs_ack" && f.id === "u1" && f.off === body.length);
c2.send({ t: "fs_done", sid: "s3", id: "u1" });
check("上传完成", (await c2.waitFor((f) => f.t === "fs_res" && f.id === "u1" && f.size === body.length)) !== null);
c2.send({ t: "fs_read", sid: "s3", id: "d1", path: dest });
await c2.waitFor((f) => f.t === "fs_res" && f.id === "d1");
const parts = [];
const offDone = c2.waitFor((f) => f.t === "fs_done" && f.id === "d1");
for (;;) {
  const fresh = c2.frames.filter((f) => f.t === "fs_data" && f.id === "d1" && !parts.some((p) => p.off === f.off));
  for (const f of fresh) parts.push({ off: f.off, b: Buffer.from(f.d, "base64") });
  const have = parts.reduce((n, p) => n + p.b.length, 0);
  if (fresh.length) c2.send({ t: "fs_ack", sid: "s3", id: "d1", off: have });
  if (have >= body.length) break;
  await new Promise((res) => setTimeout(res, 50));
}
await offDone;
check("下载内容一致", Buffer.concat(parts.sort((a, b) => a.off - b.off).map((p) => p.b)).equals(body));
c2.send({ t: "fs_rm", sid: "s3", id: "r1", path: dest });
check("删除文件", !(await c2.waitFor((f) => f.t === "fs_res" && f.id === "r1"))?.err);
// Docker 面板 (#206): 挂在同一个会话上; 本机没有 Docker 时回 available=false 和原因, 有就回容器列表
c2.send({ t: "dk_list", sid: "s3", id: "k1" });
const dk = await c2.waitFor((f) => f.t === "dk_res" && f.id === "k1");
check("dk_list 有回包", dk !== null && (dk.available === false ? typeof dk.err === "string" : Array.isArray(dk.containers)), JSON.stringify(dk)?.slice(0, 200));
c2.send({ t: "dk_list", sid: "nope", id: "k2" });
check("dk_* 不能挂在别人的会话上", (await c2.waitFor((f) => f.t === "dk_res" && f.id === "k2"))?.err !== undefined);
c2.send({ t: "term_close", sid: "s3" });
c2.ws.close();

// Docker 页 (#206): 独立的 kind = "dk" 会话, 探针不开 pty; dk_* 可用, fs_* 被拒
r = await call(POST, `${V1}/shell/ticket`, access, { subject: "e2e-shell", password: PASS });
const c3 = client(access, "e2e-term-dk");
await c3.open;
c3.send({ t: "term_open", sid: "d1", subject: "e2e-shell", ticket: r.body.ticket, cols: 80, rows: 24, kind: "dk" });
check("Docker 会话就绪", (await c3.waitFor((f) => f.t === "term_ready" && f.sid === "d1")) !== null);
c3.send({ t: "dk_list", sid: "d1", id: "k3" });
const dk3 = await c3.waitFor((f) => f.t === "dk_res" && f.id === "k3");
check("Docker 会话上 dk_list 有回包", dk3 !== null && (dk3.available === false ? typeof dk3.err === "string" : Array.isArray(dk3.containers)), JSON.stringify(dk3)?.slice(0, 200));
c3.send({ t: "dk_compose", sid: "d1", id: "k4", project: "e2e-none" });
const cf = await c3.waitFor((f) => f.t === "dk_res" && f.id === "k4");
check("dk_compose 回 files 数组或原因", cf !== null && (Array.isArray(cf.files) || typeof cf.err === "string"), JSON.stringify(cf)?.slice(0, 200));
c3.send({ t: "fs_list", sid: "d1", id: "l9", path: "~" });
check("Docker 会话不能操作文件", typeof (await c3.waitFor((f) => f.t === "fs_res" && f.id === "l9"))?.err === "string");
check("Docker 会话没有 shell 输出", !c3.frames.some((f) => f.t === "term" && f.sid === "d1"));
c3.send({ t: "term_close", sid: "d1" });
c3.ws.close();

r = await call("GET", `${V1}/cf/usage`, access);
check("CF 额度未配置时返回 configured=false", r.status === 200 && r.body.configured === false, JSON.stringify(r.body));

for (const p of procs) p.kill();
console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(failures.length ? 1 : 0);
