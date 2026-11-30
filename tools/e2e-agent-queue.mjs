// Agent GUI 排队消息存探针 (#193): 两台设备看到同一个队列, 这一轮结束探针自己发下一条 (没开网页也发)
// 用法: node tools/e2e-agent-queue.mjs   (不需要服务端; 用假 ACP Agent)
import { createHash, webcrypto } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgent } from "./probe-agent.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOCK = path.join(HERE, "fixtures", "mock-acp-agent.mjs");
const WAIT_MS = 8000;
const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
const QUEUE = "queue";
const AG_REQ = "ag_req";
const ALLOW = "allow";
const IMG = { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" };

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const text = (t) => ({ type: "text", text: t });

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
  // 最近一个队列帧
  queue(sid) {
    return this.frames.filter((f) => f.t === QUEUE && f.sid === sid).at(-1)?.items;
  }
  close() {
    this.ws.close();
    return this.closed;
  }
}

async function waitFor(fn, ms = WAIT_MS) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("等待超时");
    await sleep(30);
  }
}

async function main() {
  const home = tmp("agq-home-");
  const cwd = tmp("agq-cwd-");
  const hub = [];
  const agent = await createAgent({ send: (f) => hub.push(f), subject: "pc", listen: "127.0.0.1:0", home, indexMergeMs: 300 });
  const wsUrl = `ws://127.0.0.1:${agent.port}/ws`;
  const devA = await device("桌面");
  const devB = await device("笔记本");
  for (const [pid, d] of [["p1", devA], ["p2", devB]]) agent.handle({ t: "ag_pair", pid, device: { id: d.id, name: d.name, pub: d.pub } });

  const A = new Client(wsUrl, devA);
  const B = new Client(wsUrl, devB);
  await A.wait((f) => f.t === "ready");
  await B.wait((f) => f.t === "ready");
  // 假 Agent 声明收图片: 排队里的图片块应原样发出 (不收图片时的改写见 e2e-agent-runtime.mjs)
  await A.hx("instances/save", { id: "mock", name: "假 Agent", kind: "custom", cmd: process.execPath, args: [MOCK], env: { MOCK_ACP_IMAGE: "1" } });
  const sid = (await A.hx("session/create", { instance: "mock", cwd })).id;
  const qfile = path.join(home, "sessions", `${sid}.queue.json`);
  A.send({ t: "attach", sid });
  B.send({ t: "attach", sid });
  const qa0 = await A.wait((f) => f.t === QUEUE && f.sid === sid);
  await B.wait((f) => f.t === QUEUE && f.sid === sid);
  check("附着时下发队列 (空)", Array.isArray(qa0.items) && qa0.items.length === 0);

  // 空闲时 add: 直接发, 不进队列
  let a0 = A.mark();
  const direct = await A.hx("queue/add", { sid, blocks: [text("第一轮")] });
  check("空闲时 queue/add 直接发出", direct.sent === true && direct.items.length === 0);
  const req1 = await A.wait((f) => f.t === "perm_req", a0);
  check("直接发的这条开了一轮", req1.card.goal === "第一轮", req1.card.goal);

  // 运行中: A 加一条带图, B 加一条, 两端看到同一个队列
  await A.hx("queue/add", { sid, blocks: [text("第二条"), IMG] });
  const r2 = await B.hx("queue/add", { sid, blocks: [text("第三条")] });
  check("queue/add 返回整个队列", r2.items.length === 2 && r2.items.every((x) => typeof x.id === "string" && typeof x.at === "number"));
  await waitFor(() => A.queue(sid)?.length === 2 && B.queue(sid)?.length === 2);
  check("两台设备看到同一个队列", JSON.stringify(A.queue(sid)) === JSON.stringify(B.queue(sid)));
  check("内容块原样保留 (含图片)", JSON.stringify(A.queue(sid)[0].blocks[1]) === JSON.stringify(IMG));
  check("队列落盘", JSON.parse(fs.readFileSync(qfile, "utf8")).items.length === 2);
  const [i2, i3] = A.queue(sid);
  await B.hx("queue/move", { sid, id: i3.id, index: 0 });
  await waitFor(() => A.queue(sid)?.[0]?.id === i3.id);
  check("queue/move 调序同步到另一台", A.queue(sid).map((x) => x.id).join() === [i3.id, i2.id].join());
  await A.hx("queue/update", { sid, id: i3.id, blocks: [text("第三条 (改)")] });
  await waitFor(() => B.queue(sid)?.[0]?.blocks[0]?.text === "第三条 (改)");
  check("queue/update 同步", true);
  const tmpItem = (await A.hx("queue/add", { sid, blocks: [text("临时")] })).items.at(-1);
  await B.hx("queue/remove", { sid, id: tmpItem.id });
  await waitFor(() => A.queue(sid)?.length === 2);
  check("queue/remove 同步", !A.queue(sid).some((x) => x.id === tmpItem.id));
  check("remove 不存在的条目不报错", (await A.hx("queue/remove", { sid, id: "nope" })).items.length === 2);
  check("坏 blocks 拒绝", String(await A.hx("queue/add", { sid, blocks: "x" }).catch((e) => e.message)).includes("blocks"));
  check("未知 queue 方法报 未知方法", String(await A.hx("queue/nope", { sid }).catch((e) => e.message)).includes("未知方法"));

  // 两台都关掉网页: Hub 答复后这一轮结束, 探针自己发队首
  await A.close();
  await B.close();
  agent.handle({ t: "ag_answer", aid: "a1", sid, rid: req1.rid, option: ALLOW });
  const req2 = await waitFor(() => hub.find((f) => f.t === AG_REQ && f.card.sid === sid && f.card.rid !== req1.rid)?.card);
  check("没开网页: 这一轮结束探针发队首", req2.goal === "第三条 (改)", req2.goal);
  check("发出后队列与文件只剩一条", JSON.parse(fs.readFileSync(qfile, "utf8")).items.length === 1);

  // 重新打开: 看到剩下的一条; 这一轮结束再发最后一条, 队列清空, 文件删掉
  const C = new Client(wsUrl, devA);
  await C.wait((f) => f.t === "ready");
  C.send({ t: "attach", sid });
  const qc = await C.wait((f) => f.t === QUEUE && f.sid === sid);
  check("重新附着看到剩下的队列", qc.items.length === 1 && qc.items[0].id === i2.id);
  const c0 = C.mark();
  agent.handle({ t: "ag_answer", aid: "a2", sid, rid: req2.rid, option: ALLOW });
  const req3 = await C.wait((f) => f.t === "perm_req" && f.rid !== req2.rid, c0);
  check("再结束一轮: 发出带图的那条 (只发一次)", req3.card.goal === "第二条" && C.frames.slice(c0).filter((f) => f.t === "acp" && f.m.method === "session/prompt").length === 1, req3.card.goal);
  const promptOut = C.frames.slice(c0).find((f) => f.t === "acp" && f.m.method === "session/prompt");
  check("探针发出的 prompt 带原样图片块", JSON.stringify(promptOut?.m.params.prompt?.[1]) === JSON.stringify(IMG));
  // 队列帧在新一轮的 prompt 之前到 (网页不会自己再发)
  const iq = C.frames.findIndex((f, i) => i >= c0 && f.t === QUEUE && f.items.length === 0);
  const ip = C.frames.indexOf(promptOut);
  check("队列帧先于新一轮 prompt", iq >= 0 && iq < ip, `${iq} ${ip}`);
  check("队列清空后删掉文件", !fs.existsSync(qfile));
  C.send({ t: "perm", sid, rid: req3.rid, option: ALLOW });
  await C.wait((f) => f.t === "session" && f.info.id === sid && f.info.state === "idle", c0);

  // 删会话时一并删队列文件
  await C.hx("session/close", { sid });
  await C.hx("queue/add", { sid, blocks: [text("关着时排的")] });
  check("会话没在运行: 只排队不发", JSON.parse(fs.readFileSync(qfile, "utf8")).items.length === 1);
  await C.hx("session/delete", { sid });
  check("session/delete 删掉队列文件", !fs.existsSync(qfile));
  await C.close();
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
