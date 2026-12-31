// Agent GUI 运行时语义 (#126, 对齐 t3code AcpSessionRuntime): 提示词串行与迟到回包, 停止超时, 探针重启补中断, 拒绝并说明不打断这一轮, 换 Agent 期间的消息排队
// 用法: node tools/e2e-agent-runtime.mjs   (不需要服务端; 用假 ACP Agent, 见 tools/fixtures/mock-acp-agent.mjs 的文本标记)
import { createHash, webcrypto } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAgent } from "./probe-agent.mjs";
import { usageReset, ACP2_CAPS } from "./probe-agent-runtime.mjs";
import { SessionLog } from "./probe-agent-store.mjs";
import { ClientSide } from "./probe-agent-acp.mjs";
import { ORCH_ENV_TOKEN, ORCH_ENV_URL, ORCH_TOKEN_HEADER } from "./probe-agent-orch-mcp.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOCK = path.join(HERE, "fixtures", "mock-acp-agent.mjs");
const WAIT_MS = 8000;
// 停止超时调短, 测试不用等 15 秒
const CANCEL_MS = 1500;
// 假 Agent 的迟到回包在正常回包后 400ms 到, 多等一点
const LATE_WAIT_MS = 700;
const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
const RPC = "2.0";
const ACP = "acp";
const ACP_OUT = "acp_out";
const SESSION = "session";
const PERM_REQ = "perm_req";
const PERM_DONE = "perm_done";
const QUEUE = "queue";
const PROMPT = "session/prompt";
const CANCEL = "session/cancel";
const ALLOW = "allow";
const INTERRUPTED = "_hx/interrupted";

const STOP_CANCELLED = "cancelled";
const CONTENT = "content";
const IDLE = "idle";
const DIR_IN = "in";
const INST = "mock";
const INST_RO = "mock-ro";
const PERM = "perm";
const CREATE = "session/create";
const QUEUED_TEXT = "排队这条";

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const text = (t) => [{ type: "text", text: t }];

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
  prompt(sid, id, t) {
    this.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, id, method: PROMPT, params: { prompt: text(t) } } });
  }
  reply(id, from) {
    return this.wait((f) => f.t === ACP && f.m.id === id && f.m.method === undefined, from);
  }
  info(sid, pred, from) {
    return this.wait((f) => f.t === SESSION && f.info.id === sid && pred(f.info), from).then((f) => f.info);
  }
  close() {
    this.ws.close();
    return this.closed;
  }
}

// 日志文件里的条目
const logOf = (home, sid) => fs.readFileSync(path.join(home, "sessions", `${sid}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l));

async function boot(home) {
  const agent = await createAgent({ send: () => {}, subject: "pc", listen: "127.0.0.1:0", home, indexMergeMs: 300, cancelMs: CANCEL_MS });
  return { agent, url: `ws://127.0.0.1:${agent.port}/ws` };
}

async function open(url, dev, sid) {
  const c = new Client(url, dev);
  await c.wait((f) => f.t === "ready");
  if (sid) c.send({ t: "attach", sid });
  return c;
}

// P0-2: 运行中发 prompt -> 排队 (hxQueued); 迟到的旧回包不结束新一轮
async function serial(A, agent, home, sid) {
  const a0 = A.mark();
  A.prompt(sid, 1, "迟到回包 第一轮");
  const r1 = await A.wait((f) => f.t === PERM_REQ, a0);
  A.prompt(sid, 2, QUEUED_TEXT);
  const q = await A.reply(2, a0);
  check("运行中再发 prompt: 回包带 hxQueued", typeof q.m.result?.hxQueued === "string", JSON.stringify(q.m));
  const qf = await A.wait((f) => f.t === QUEUE && f.sid === sid && f.items.length === 1, a0);
  check("排队条目就是这条 prompt", qf.items[0].id === q.m.result.hxQueued && qf.items[0].blocks[0].text === QUEUED_TEXT);
  check("排队的 prompt 不进日志", !logOf(home, sid).some((e) => e.m.method === PROMPT && e.m.params?.prompt?.[0]?.text === QUEUED_TEXT));
  A.send({ t: PERM, sid, rid: r1.rid, option: ALLOW });
  const end1 = await A.reply(1, a0);
  check("第一轮按自己的回包结束", end1.m.result?.stopReason === "end_turn");
  const r2 = await A.wait((f) => f.t === PERM_REQ && f.rid !== r1.rid, a0);
  check("第一轮结束探针发出排队的那条", r2.card.goal === QUEUED_TEXT, r2.card.goal);
  await sleep(LATE_WAIT_MS);
  const s = agent._ctx.sessions.get(sid);
  const pid = end1.pid;
  const dup = logOf(home, sid).filter((e) => e.dir === DIR_IN && e.m.id === pid && e.m.method === undefined).length;
  check("迟到的旧回包照记日志", dup === 2, String(dup));
  check("迟到的旧回包不结束新一轮", s.turn?.goal === QUEUED_TEXT && s.info.state === "waiting", `${s.turn?.goal} ${s.info.state}`);
  const a1 = A.mark();
  A.send({ t: PERM, sid, rid: r2.rid, option: ALLOW });
  await A.info(sid, (i) => i.state === IDLE, a1);
  check("新一轮由它自己的回包结束", !s.turn);
}

// P0-3: 停止后 Agent 不回包 -> 超时补 cancelled 回包并结束进程; 按时回包的不结束进程
async function cancel(A, agent, sid) {
  const s = agent._ctx.sessions.get(sid);
  let a0 = A.mark();
  A.prompt(sid, 3, "延迟回包");
  let r = await A.wait((f) => f.t === PERM_REQ, a0);
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, method: CANCEL, params: {} } });
  await A.info(sid, (i) => i.stopping === true, a0);
  const done = await A.wait((f) => f.t === PERM_DONE && f.rid === r.rid, a0);
  check("停止: 未决审批答 cancelled", done.option === null);
  const ok = await A.reply(3, a0);
  check("Agent 按时回包: stopReason=cancelled", ok.m.result?.stopReason === STOP_CANCELLED);
  const idle = await A.info(sid, (i) => i.state === IDLE, a0);
  check("按时回包: 不结束进程, stopping 清掉", s.live() && idle.stopping === undefined && !idle.err);

  a0 = A.mark();
  A.prompt(sid, 4, "不理停止");
  r = await A.wait((f) => f.t === PERM_REQ, a0);
  const t0 = Date.now();
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, method: CANCEL, params: {} } });
  await A.info(sid, (i) => i.stopping === true, a0);
  const syn = await A.reply(4, a0);
  const took = Date.now() - t0;
  check("不回包: 超时后补 cancelled 回包 (发起端认得自己的 id)", syn.m.result?.stopReason === STOP_CANCELLED && took >= CANCEL_MS * 0.9, `${took}ms`);
  const err = await A.info(sid, (i) => i.state === "error", a0);
  check("超时后结束进程并写明原因", !s.live() && /没响应停止/.test(err.err ?? "") && err.stopping === undefined, err.err);
}

// #2419: 会话里的 hxaioa ctx listen 经编排端点交来取消 / 续跑 (cli/src/ctx-local.mjs ctlApply 同形): Agent 进程带端点与会话令牌; resume 把退出的进程拉回来, cancel 停当前一轮
async function ctlOrch(A, agent, sid) {
  const s = agent._ctx.sessions.get(sid);
  const env = agent._ctx.orch.procEnv(s);
  check("ACP 会话里 Agent 进程带编排端点与会话令牌", !!env[ORCH_ENV_URL] && !!env[ORCH_ENV_TOKEN]);
  const post = (ctl) => fetch(env[ORCH_ENV_URL], { method: "POST", headers: { "content-type": "application/json", [ORCH_TOKEN_HEADER]: env[ORCH_ENV_TOKEN] }, body: JSON.stringify({ op: "ctl", ctl }) }).then((r) => r.json());
  check("续跑前进程已结束", !s.live());
  const r = await post({ op: "resume", session: sid });
  check("ctl resume: 进程拉回来", r.ok && s.live(), JSON.stringify(r));
  const other = await post({ op: "resume", session: "not-mine" });
  check("ctl resume 只认本会话或子会话", !other.ok && /只能续跑/.test(other.err ?? ""), JSON.stringify(other));
  const a0 = A.mark();
  A.prompt(sid, 30, "延迟回包");
  await A.wait((f) => f.t === PERM_REQ, a0);
  const c = await post({ op: "cancel" });
  check("ctl cancel: 当前一轮在跑, 发了停止", c.ok && c.r.running === true, JSON.stringify(c));
  const ok = await A.reply(30, a0);
  check("ctl cancel: Agent 回 cancelled", ok.m.result?.stopReason === STOP_CANCELLED);
  await A.info(sid, (i) => i.state === IDLE, a0);
}

// 拒绝并说明: 先拒绝, 不发 session/cancel, 说明排到队首, 这一轮结束后发出
async function rejectWithText(A, agent, home, sid) {
  await A.hx("session/resume", { sid });
  const a0 = A.mark();
  A.prompt(sid, 5, "第五轮");
  const r5 = await A.wait((f) => f.t === PERM_REQ, a0);
  await A.hx("queue/add", { sid, blocks: text("普通排队") });
  const n0 = logOf(home, sid).length;
  A.send({ t: PERM, sid, rid: r5.rid, option: null, text: "别删, 换个办法" });
  const d = await A.wait((f) => f.t === PERM_DONE && f.rid === r5.rid, a0);
  check("拒绝并说明: 按 reject_once 答", d.option === "reject");
  const end = await A.reply(5, a0);
  check("拒绝并说明: 这一轮正常结束, 没被打断", end.m.result?.stopReason === "end_turn");
  check("拒绝并说明: 不发 session/cancel", !logOf(home, sid).slice(n0).some((e) => e.m.method === CANCEL));
  const r6 = await A.wait((f) => f.t === PERM_REQ && f.rid !== r5.rid, a0);
  check("说明排在队首, 先于已排队的发出", r6.card.goal === "别删, 换个办法", r6.card.goal);
  const a1 = A.mark();
  A.send({ t: PERM, sid, rid: r6.rid, option: ALLOW });
  const r7 = await A.wait((f) => f.t === PERM_REQ && f.rid !== r6.rid, a1);
  check("再下一轮才发原来排队的", r7.card.goal === "普通排队", r7.card.goal);
  const a2 = A.mark();
  A.send({ t: PERM, sid, rid: r7.rid, option: ALLOW });
  await A.info(sid, (i) => i.state === IDLE, a2);
  check("队列发完", agent._ctx.sessions.get(sid).q.items.length === 0);
}

// R13: 附件按 promptCapabilities 适配 (t3code: 不收图片的 Agent 给保存路径), codex-acp 式的命令输出, 和当前一样的配置不转给 Agent
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
const CODEX_CALL = "call-codex-1";
const CODEX_OUT = "第一行\n第二行\n";
const SET_CONFIG = "session/set_config_option";
async function acp(A, home, sid) {
  let a0 = A.mark();
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, id: 30, method: PROMPT, params: { prompt: [...text("看图"), { type: "image", mimeType: "image/png", data: PNG, name: "截图.png" }] } } });
  await A.reply(30, a0);
  const said = logOf(home, sid).filter((e) => e.m.params?.update?.sessionUpdate === "agent_message_chunk").at(-1)?.m.params.update.content.text ?? "";
  const file = /已存到: (.+?)\]/.exec(said)?.[1];
  check("不收图片的 Agent: 图存成文件, 换成带路径的文字", said.startsWith('text:看图|text:[附带的图片 "截图.png"') && Boolean(file) && fs.readFileSync(file).toString("base64") === PNG, said);
  check("附件存在探针目录下, 不进会话目录", Boolean(file) && file.startsWith(path.join(home, "attachments", sid)));
  check("日志里的用户消息仍是图片 (网页照样显示)", logOf(home, sid).some((e) => e.dir === "out" && e.m.method === PROMPT && e.m.params.prompt.some((b) => b.type === "image" && b.data === PNG)));
  // 非图片附件: 二进制存成文件 (保留扩展名), 文本在不收内嵌资源时展开成文字
  a0 = A.mark();
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, id: 29, method: PROMPT, params: { prompt: [...text("看图 附文件"), { type: "resource", name: "说明.pdf", resource: { uri: "file:///说明.pdf", mimeType: "application/pdf", blob: PNG } }, { type: "resource", name: "a.txt", resource: { uri: "file:///a.txt", mimeType: "text/plain", text: "你好" } }] } } });
  await A.reply(29, a0);
  const said2 = logOf(home, sid).filter((e) => e.m.params?.update?.sessionUpdate === "agent_message_chunk").at(-1)?.m.params.update.content.text ?? "";
  check("文件附件: 二进制落盘带扩展名, 文本展开", /\[附带的文件 "说明.pdf" 已存到: .+\.pdf\]/.test(said2) && said2.includes('[附带的文件 "file:///a.txt":]'), said2);

  a0 = A.mark();
  A.prompt(sid, 31, "Codex 终端");
  await A.reply(31, a0);
  const r = await A.hx("tool/output", { sid, toolCallId: CODEX_CALL });
  check("codex-acp 自己跑的命令: tool/output 给全量输出与退出码", r.content?.[0]?.output === CODEX_OUT && r.content[0].exitStatus?.exitCode === 0, JSON.stringify(r.content));

  const n0 = logOf(home, sid).length;
  a0 = A.mark();
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, id: 32, method: SET_CONFIG, params: { configId: "model", value: "mock-1" } } });
  const same = await A.reply(32, a0);
  check("设成当前值: 直接回当前配置, 不转给 Agent 也不记日志", same.m.result?.configOptions?.[0]?.currentValue === "mock-1" && logOf(home, sid).length === n0, String(logOf(home, sid).length - n0));
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, id: 33, method: SET_CONFIG, params: { configId: "model", value: "mock-2" } } });
  const diff = await A.reply(33, a0);
  check("设成别的值照常转给 Agent", diff.m.result?.configOptions?.[0]?.currentValue === "mock-2" && logOf(home, sid).some((e) => e.m.method === SET_CONFIG));
}

// 额度用完: 从错误文本解析恢复时间, 放进 info.errInfo
async function limit(A, sid) {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const H = 3600_000;
  check("解析 Claude Code 的 |秒级时间戳", usageReset("Claude AI usage limit reached|1733068800", now) === 1733068800_000);
  check("解析 resets at ISO 时间", usageReset("usage limit, resets at 2026-12-01T10:00:00Z", now) === Date.parse("2026-12-01T10:00:00Z"));
  check("解析 try again in 4 days 2 hours", usageReset("Try again in 4 days 2 hours.", now) === now + 98 * H);
  check("解析 retry after 2 minutes and 30 seconds", usageReset("quota exceeded, retry after 2 minutes and 30 seconds", now) === now + 150_000);
  const pm = new Date(usageReset("limit reached, resets 3pm", now));
  check("解析 resets 3pm (本机时区下一个 15 点)", pm.getHours() === 15 && pm.getMinutes() === 0 && pm.getTime() > now && pm.getTime() - now <= 24 * H);
  check("没有时间的不瞎猜", usageReset("Insufficient Balance", now) === undefined);
  const a0 = A.mark();
  const t0 = Date.now();
  A.prompt(sid, 9, "额度用完");
  const info = await A.info(sid, (i) => i.state === "error", a0);
  const want = t0 + 2.5 * H;
  check("额度用完: err 带 usage_limit", info.err?.startsWith("usage_limit"), info.err);
  check("额度用完: errInfo 带恢复时间", info.errInfo?.kind === "usage_limit" && Math.abs(info.errInfo.resetAt - want) < 60_000, JSON.stringify(info.errInfo));
}

// 补发体积: 同一工具的全量 content 只留最后一份 (O(n) 而不是 O(n²)), 归约结果不变
function replay() {
  const dir = tmp("agr-log-");
  const log = new SessionLog(dir, "s1");
  const N = 80;
  const up = (u) => ({ jsonrpc: RPC, method: "session/update", params: { sessionId: "x", update: u } });
  log.markTurn();
  log.append("out", { jsonrpc: RPC, id: "p1", method: PROMPT, params: { prompt: text("跑") } });
  log.append(DIR_IN, up({ sessionUpdate: "tool_call", toolCallId: "t1", kind: "execute", status: "pending", content: [] }));
  let out = "";
  for (let i = 0; i < N; i++) {
    out += `第 ${i} 行输出\n`;
    log.append(DIR_IN, up({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress", content: [{ type: CONTENT, content: { type: "text", text: out } }], rawOutput: { output: out } }));
  }
  const raw = fs.statSync(log.file).size;
  const w = log.window();
  const bytes = JSON.stringify(w.items).length;
  const last = w.items.at(-1).m.params.update;
  const withContent = w.items.filter((e) => CONTENT in (e.m.params?.update ?? {})).length;
  check("补发只带最后一份全量输出", withContent === 1 && last.content[0].content.text === out && last.rawOutput.output === out, String(withContent));
  check("补发体积线性 (远小于日志)", bytes < raw / 5, `${bytes} / ${raw}`);
  check("条目数不变 (状态更新都在)", w.items.length === N + 2, String(w.items.length));
  const since = log.since(1);
  check("断线补帧同样去重", since.items.filter((e) => CONTENT in (e.m.params?.update ?? {})).length === 1);
  log.close();
}

// fs / terminal 能力按实例开关如实声明给 Agent, 关掉的请求不接
async function caps(A, cwd) {
  const on = await A.hx(CREATE, { instance: INST, cwd });
  // ACP v2 的提问表单与 Agent 终端事件 (probe-agent-acp2.mjs) 一并声明
  const want = JSON.stringify({ fs: { readTextFile: true, writeTextFile: true }, terminal: true, ...ACP2_CAPS });
  check("默认: 声明 fs 与 terminal (加 ACP v2 能力)", JSON.stringify(on.caps?.agentInfo?._meta?.clientCapabilities) === want && JSON.stringify(on.caps?.client) === want);
  await A.hx("instances/save", { id: INST_RO, name: "只读假 Agent", kind: "custom", cmd: process.execPath, args: [MOCK], fs: false, terminal: false });
  const inst = (await A.hx("instances/list", {})).find((i) => i.id === INST_RO);
  check("实例存下关掉的开关", inst?.fs === false && inst?.terminal === false);
  const off = await A.hx(CREATE, { instance: INST_RO, cwd });
  const sent = off.caps?.agentInfo?._meta?.clientCapabilities;
  check("关掉后 initialize 不声明 fs / terminal", sent?.fs?.readTextFile === false && sent?.fs?.writeTextFile === false && sent?.terminal === false, JSON.stringify(sent));
  const side = new ClientSide(cwd, { fs: false, terminal: true });
  check("关掉的能力不接请求", !side.handles("fs/read_text_file") && side.handles("terminal/create"));
  for (const sid of [on.id, off.id]) await A.hx("session/delete", { sid });
}

// 换 Agent 时新 Agent 起得慢 (真机约 25 秒): 期间发的 prompt 进探针队列, 换完 (交接标记之后) 按顺序发出, 不报 "没 initialize"
const INST_SLOW = "mock-slow";
const SWITCH_DELAY_MS = 1500;
const SW_FIRST = "换中第一条";
const SW_SECOND = "换中第二条";
async function switchSlow(A, agent, home, cwd) {
  await A.hx("instances/save", { id: INST_SLOW, name: "慢假 Agent", kind: "custom", cmd: process.execPath, args: [MOCK], env: { MOCK_ACP_INIT_DELAY_MS: String(SWITCH_DELAY_MS) } });
  const sid = (await A.hx(CREATE, { instance: INST, cwd })).id;
  A.send({ t: "attach", sid });
  // 先聊一轮, 交接时才有记录可带
  const b0 = A.mark();
  A.prompt(sid, 20, "交接前");
  const r0 = await A.wait((f) => f.t === PERM_REQ && f.sid === sid, b0);
  A.send({ t: PERM, sid, rid: r0.rid, option: ALLOW });
  await A.reply(20, b0);
  await A.info(sid, (i) => i.state === IDLE, b0);
  const s0 = await A.wait((f) => f.t === "stats" && f.sid === sid && f.tot?.out > 0, b0);
  check("累计 token 按轮回包累加 (stats.tot)", s0.tot.out === 120 && s0.tot.in === 200 && s0.tot.cr === 1000 && s0.tot.cw === 180, JSON.stringify(s0.tot));
  const a0 = A.mark();
  const sw = A.hx("session/switch", { sid, instance: INST_SLOW, modeShow: { id: "plan", name: "计划" } });
  const during = await A.info(sid, (i) => Boolean(i.switching), a0);
  check("换 Agent 中: info.switching 带目标与模式", during.switching.to === "慢假 Agent" && during.switching.mode === "plan" && during.switching.modeName === "计划", JSON.stringify(during.switching));
  A.prompt(sid, 21, SW_FIRST);
  A.prompt(sid, 22, SW_SECOND);
  const q1 = await A.reply(21, a0);
  const q2 = await A.reply(22, a0);
  check("换 Agent 中发的 prompt 进探针队列 (hxQueued)", typeof q1.m.result?.hxQueued === "string" && typeof q2.m.result?.hxQueued === "string", JSON.stringify([q1.m, q2.m]));
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, id: 23, method: "session/set_mode", params: { modeId: "plan" } } });
  const sm = await A.reply(23, a0);
  check("换 Agent 中别的请求回错, 不转给没就绪的 Agent", Boolean(sm.m.error), JSON.stringify(sm.m));
  const done = await sw;
  check("换完 switching 清掉", done.switching === undefined && agent._ctx.sessions.get(sid).info.switching === undefined);
  const r1 = await A.wait((f) => f.t === PERM_REQ && f.sid === sid, a0);
  check("换完先发第一条", r1.card.goal === SW_FIRST, r1.card.goal);
  const a1 = A.mark();
  A.send({ t: PERM, sid, rid: r1.rid, option: ALLOW });
  const r2 = await A.wait((f) => f.t === PERM_REQ && f.sid === sid && f.rid !== r1.rid, a1);
  check("再发第二条", r2.card.goal === SW_SECOND, r2.card.goal);
  const a2 = A.mark();
  A.send({ t: PERM, sid, rid: r2.rid, option: ALLOW });
  await A.info(sid, (i) => i.state === IDLE, a2);
  const log = logOf(home, sid);
  const ho = log.findIndex((e) => e.m.method === "_hx/handoff");
  const ps = log.map((e, i) => [e, i]).filter(([e, i]) => e.m.method === PROMPT && i > ho);
  const texts = ps.map(([e]) => e.m.params.prompt.filter((b) => !b._meta?.hxHandoff).map((b) => b.text).join(""));
  check("两条 prompt 都在交接标记之后, 按顺序", ho >= 0 && ps.length === 2 && log.slice(0, ho).filter((e) => e.m.method === PROMPT).length === 1 && texts.join("|") === `${SW_FIRST}|${SW_SECOND}`, `${ho} ${texts}`);
  check("第一条带上交接记录", ps[0]?.[0].m.params.prompt.some((b) => b._meta?.hxHandoff) === true);
  check("没有 prompt 报错 (-32600 没 initialize)", !log.some((e) => e.dir === DIR_IN && e.m.error), JSON.stringify(log.find((e) => e.dir === DIR_IN && e.m.error)?.m));
  check("队列发完", agent._ctx.sessions.get(sid).q.items.length === 0);
  const s2 = await A.wait((f) => f.t === "stats" && f.sid === sid && f.tot?.out === 360, a2).catch(() => null);
  check("换 Agent 后累计 token 接着加 (3 轮)", s2?.tot.cr === 3000, JSON.stringify(s2?.tot));
  const ti = agent._ctx.sessions.get(sid).info;
  check("换 Agent 交接不改标题 (新 Agent 起的 \"… 会话交接\" 不用)", ti.title === "交接前" && log.some((e) => e.m.params?.update?.title === "继续之前的会话交接"), ti.title);
  await A.hx("session/delete", { sid });
}

// 跑完一轮 (允许审批), 返回这一轮后的上下文 [已用, 窗口]
async function turnCtx(A, agent, sid, id) {
  const a = A.mark();
  A.prompt(sid, id, "看窗口");
  const r = await A.wait((f) => f.t === PERM_REQ && f.sid === sid, a);
  A.send({ t: PERM, sid, rid: r.rid, option: ALLOW });
  await A.reply(id, a);
  return agent._ctx.sessions.get(sid).stats.ctx;
}

// P0-4: 探针在一轮中途退出, 重启后日志补 _hx/interrupted 与 cancelled 回包, 只补一次
async function restart(home, dev, sid) {
  let { agent, url } = await boot(home);
  let A = await open(url, dev, sid);
  await A.wait((f) => f.t === "window" && f.sid === sid);
  const rs = await A.hx("session/resume", { sid });
  check("恢复后清掉上次的 errInfo", rs.errInfo === undefined && !rs.err, JSON.stringify(rs.errInfo));
  // 先跑一轮记下当前模型的窗口 (200K); 重启后的 Agent 进程把窗口报小 (模拟 claude-acp 恢复后对 [1m] 报 140K)
  const win0 = (await turnCtx(A, agent, sid, 30))?.[1];
  await A.hx("instances/save", { id: INST, name: "假 Agent", kind: "custom", cmd: process.execPath, args: [MOCK], env: { MOCK_ACP_CTX_SIZE: "140000" } });
  const a0 = A.mark();
  A.prompt(sid, 8, "不理停止 重启前");
  await A.wait((f) => f.t === PERM_REQ, a0);
  const pid = (await A.wait((f) => f.t === ACP && f.m.method === PROMPT && f.m.id === 8, a0)).pid;
  await A.close();
  const timersBefore = agent._index.pending();
  agent.close();
  check("退出时清掉还没触发的延迟保存 / 索引上报定时器", timersBefore > 0 && agent._index.pending() === 0, `${timersBefore} -> ${agent._index.pending()}`);
  await sleep(200);

  ({ agent, url } = await boot(home));
  A = await open(url, dev, sid);
  const w = await A.wait((f) => f.t === "window" && f.sid === sid);
  const items = w.items;
  const ip = items.findIndex((e) => e.m.method === PROMPT && e.m.id === pid);
  const ii = items.findIndex((e, i) => i > ip && e.m.method === INTERRUPTED);
  const ir = items.findIndex((e) => e.m.method === undefined && e.m.id === pid);
  check("重启后补 _hx/interrupted (reason=probe_restart)", ii > ip && ip >= 0 && items[ii]?.m.params?.reason === "probe_restart", `${ip} ${ii}`);
  check("重启后补 cancelled 回包, 在中断标记之后", ir > ii && items[ir]?.m.result?.stopReason === STOP_CANCELLED, `${ii} ${ir}`);
  const st = A.frames.find((f) => f.t === "ready").sessions.find((x) => x.id === sid);
  check("重启后会话是关闭状态", st?.state === "closed", st?.state);
  check("用量只存不广播 (info 里没有 usage)", st && !("usage" in st));
  const sf = await A.wait((f) => f.t === "stats" && f.sid === sid);
  check("重启后底栏不清零: 上下文接上, 费用跨进程累计 (两个进程各 0.045)", sf.ctx?.[0] === 53000 && sf.cost >= 0.089, JSON.stringify(sf));
  // 累计 token = 日志里每个 prompt 第一份回包的 usage 之和 (迟到的重复回包, 停止超时后才到的不算)
  const asked = new Set();
  let want = 0;
  for (const { dir, m } of logOf(home, sid)) {
    if (m.method === PROMPT) asked.add(m.id);
    else if (dir === DIR_IN && m.method === undefined && asked.delete(m.id)) want += m.result?.usage?.outputTokens ?? 0;
  }
  check("重启后累计 token 接上 (跨进程, 等于日志里各轮之和)", want > 0 && sf.tot?.out === want, `${JSON.stringify(sf.tot)} 应为 out=${want}`);
  check("重启后上下文窗口从持久化恢复 (200K)", win0 === 200000 && sf.ctx?.[1] === win0, JSON.stringify(sf.ctx));
  await A.hx("session/resume", { sid });
  check("恢复后 Agent 报 140K, 同一模型下窗口仍是 200K", (await turnCtx(A, agent, sid, 31))?.[1] === 200000);
  const other = agent._ctx.sessions.get(sid).info.model === "mock-2" ? "mock-1" : "mock-2";
  A.send({ t: ACP_OUT, sid, m: { jsonrpc: RPC, id: 32, method: SET_CONFIG, params: { configId: "model", value: other } } });
  await A.reply(32, 0);
  check("换了模型按新报的窗口 (140K)", (await turnCtx(A, agent, sid, 33))?.[1] === 140000);
  const out = await A.hx("tool/output", { sid, toolCallId: CODEX_CALL });
  check("重启后 codex 命令的全量输出从日志重拼", out.content?.[0]?.output === CODEX_OUT, JSON.stringify(out.content));
  await A.close();
  agent.close();

  ({ agent, url } = await boot(home));
  const count = logOf(home, sid).filter((e) => e.m.method === INTERRUPTED).length;
  check("再重启不重复补", count === 1, String(count));
  agent.close();
}

async function main() {
  const home = tmp("agr-home-");
  const cwd = tmp("agr-cwd-");
  const { agent, url } = await boot(home);
  const dev = await device("桌面");
  agent.handle({ t: "ag_pair", pid: "p1", device: { id: dev.id, name: dev.name, pub: dev.pub } });
  const A = await open(url, dev);
  await A.hx("instances/save", { id: INST, name: "假 Agent", kind: "custom", cmd: process.execPath, args: [MOCK] });
  const sid = (await A.hx(CREATE, { instance: INST, cwd })).id;
  A.send({ t: "attach", sid });
  await A.wait((f) => f.t === QUEUE && f.sid === sid);

  replay();
  await serial(A, agent, home, sid);
  await cancel(A, agent, sid);
  await ctlOrch(A, agent, sid);
  await rejectWithText(A, agent, home, sid);
  await acp(A, home, sid);
  await limit(A, sid);
  await caps(A, cwd);
  await switchSlow(A, agent, home, cwd);
  await A.close();
  agent.close();
  await sleep(200);
  await restart(home, dev, sid);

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
