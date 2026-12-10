#!/usr/bin/env node
// 外接令牌 (#266) 端到端: 主人颁发令牌, 真 CLI 监听, 成员 @ 触发, 过滤器, 读 / 搜 / 回帖, 在读与处理中, 吊销。
// 用法: node tools/e2e-ctx.mjs (自己在随机端口起 wrangler dev --local, 数据放临时目录, 跑完删掉)
// 或对已有的全新服务端: AIOA_SERVER=http://127.0.0.1:8787 AIOA_SETUP_CODE=<SETUP_CODE> node tools/e2e-ctx.mjs
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const V1 = "/api/v1";
const RUN = Date.now().toString(36);
const PASS = "password-123";
const OWNER_DISPLAY = "恒心";
const BOT = "Codex";
const WAIT_MS = 5000;
const QUIET_MS = 2500;
const LISTEN_S = 60;
// 收到 4401 关闭帧即退出 (#482), 不等 TCP 关闭
const REVOKE_WAIT_MS = 3000;
const PHONE = "13800001111";
const SECRET_WORD = "工资";
const CLI = new URL("../cli/src/main.mjs", import.meta.url).pathname;
const SERVER_DIR = new URL("../server/", import.meta.url).pathname;
const GET = "GET";
const POST = "POST";
const PUT = "PUT";
const DELETE = "DELETE";
const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);
let failed = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "通过" : "失败"} ${name}${ok ? "" : ` ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  if (!ok) failed += 1;
}

async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

// 没给 AIOA_SERVER 时自己起一个本地服务端, 数据目录用完即删
async function localServer() {
  const dir = mkdtempSync(join(tmpdir(), "aioa-ctx-e2e-"));
  const port = await freePort();
  const code = `setup-${RUN}`;
  const args = ["wrangler", "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", join(dir, "state")];
  for (const [k, v] of [["AUTH_TOKEN", `auth-${RUN}`], ["TOKEN_SECRET", `secret-${RUN}`], ["SETUP_CODE", code]]) args.push("--var", `${k}:${v}`);
  const child = spawn("pnpm", ["exec", ...args], { cwd: SERVER_DIR, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const server = `http://127.0.0.1:${port}`;
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    const ok = await fetch(`${server}${V1}/setup`).then((r) => r.ok, () => false);
    if (ok) break;
    if (child.exitCode !== null) break;
    await sleep(500);
  }
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // 已退出
    }
    rmSync(dir, { recursive: true, force: true });
  };
  // 脚本被中断或崩了也要收掉服务端与临时目录
  process.on("exit", stop);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));
  if (!(await fetch(`${server}${V1}/setup`).then((r) => r.ok, () => false))) {
    stop();
    console.error(`本地服务端没起来:\n${log}`);
    process.exit(1);
  }
  return { server, code, stop };
}

const local = process.env.AIOA_SERVER ? null : await localServer();
const SERVER = process.env.AIOA_SERVER ?? local.server;
const CODE = process.env.AIOA_SETUP_CODE ?? local?.code;
if (!CODE) {
  console.error("对已有服务端跑需要环境变量 AIOA_SETUP_CODE (全新的数据, 还没初始化主人)");
  process.exit(1);
}

// 一句话接入 (#534): 从 "帮我按照 <url> 严格操作" 取出网页指引, 像 Agent 一样读正文
const unhtml = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
async function guideOf(line) {
  const url = /^帮我按照 (\S+) 严格操作$/.exec(line ?? "")?.[1];
  const r = url ? await fetch(url) : null;
  return { url, status: r?.status, text: r ? unhtml(await r.text()) : "" };
}
async function api(method, path, auth, body) {
  const res = await fetch(SERVER + path, {
    method,
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

function stream(token, device) {
  const ws = new WebSocket(`${SERVER.replace(/^http/, "ws")}${V1}/stream?${new URLSearchParams({ token, device })}`);
  const frames = [];
  ws.onmessage = (e) => frames.push(JSON.parse(String(e.data)));
  // 推送连接中途断了, 后面的 next 只会超时; 打出来好查
  ws.onclose = (e) => console.log(`推送连接关闭 ${device}: code=${e.code}${e.reason ? ` ${e.reason}` : ""}`);
  const next = async (test, wait = WAIT_MS) => {
    const end = Date.now() + wait;
    while (Date.now() < end) {
      const hit = frames.find(test);
      if (hit) return hit;
      await sleep(50);
    }
    return null;
  };
  const open = new Promise((r) => (ws.onopen = r));
  return { ws, frames, next, open, send: (f) => ws.send(JSON.stringify(f)) };
}

// 真 CLI: 独立 HXAIOA_HOME, 不读用户自己的配置
const HOME = mkdtempSync(join(tmpdir(), "hxaioa-ctx-"));
process.on("exit", () => rmSync(HOME, { recursive: true, force: true }));
const env = { ...process.env, HXAIOA_HOME: HOME, AIOA_CTX_SERVER: "", AIOA_CTX_TOKEN: "", HXAIOA_NO_SELF_UPDATE: "1" };
const cli = (...args) => run("node", [CLI, "ctx", ...args], { env, timeout: 30_000 }).then((r) => ({ code: 0, out: r.stdout, err: r.stderr }), (e) => ({ code: e.code, out: e.stdout ?? "", err: e.stderr ?? "" }));

// 后台 listen: 记下输出与退出码, 不阻塞脚本; 脚本结束时还在跑的一律收掉
// 不用等订阅建立: listen 从本地游标起补发, 开始监听前落库的消息照样会送达或被判为不触发
const listeners = [];
const killListeners = () => listeners.forEach((c) => c.exitCode === null && c.signalCode === null && c.kill("SIGTERM"));
process.on("exit", killListeners);
function listen(...extra) {
  const child = spawn("node", [CLI, "ctx", "listen", "--timeout", String(LISTEN_S), ...extra], { env, stdio: ["ignore", "pipe", "pipe"] });
  listeners.push(child);
  const st = { out: "", err: "", code: null };
  child.stdout.on("data", (d) => (st.out += d));
  child.stderr.on("data", (d) => (st.err += d));
  const done = new Promise((r) => child.on("exit", (c) => r((st.code = c))));
  const exited = (ms) => Promise.race([done, sleep(ms).then(() => null)]);
  return { st, child, exited };
}

const messages = async (auth) => (await api(GET, `${V1}/chats/${enc(ROOM)}/messages?before=${Number.MAX_SAFE_INTEGER}&limit=50`, auth)).data?.messages ?? [];
let ROOM = "";
const textOf = (m) => m?.data?.text ?? m?.data?.title ?? "";

try {
  // 1. 主人, 群, 成员
  let r = await api(POST, `${V1}/setup`, null, { code: CODE, name: `owner${RUN}`, password: PASS, display: OWNER_DISPLAY, device: { name: "e2e", platform: "e2e" } });
  check("初始化主人账号", r.status === 200 && r.data?.access?.startsWith("hxa_"), r);
  const O = r.data.access;
  const ownerId = r.data.user.id;
  r = await api(POST, `${V1}/chats`, O, { title: `外接测试群 ${RUN}` });
  check("主人建群", r.status === 200 && !!r.data?.chat?.channel, r);
  ROOM = r.data.chat.channel;
  const inv = await api(POST, `${V1}/chats/${enc(ROOM)}/invites`, O, { ttlHours: 1, maxUses: 1 });
  check("建群邀请", inv.status === 200 && !!inv.data?.code, inv);
  r = await api(POST, `${V1}/join`, null, { code: inv.data.code, name: `bob${RUN}`, password: PASS, display: "小明" });
  check("成员用邀请注册入群", r.status === 200 && !!r.data?.access, r);
  const B = r.data.access;
  const bobId = r.data.user.id;

  const os = stream(O, `android-o-${RUN}`);
  const bs = stream(B, `android-b-${RUN}`);
  await Promise.all([os.open, bs.open]);
  let n = 0;
  const say = async (text, extra = {}) => {
    const cid = `b${(n += 1)}-${RUN}`;
    bs.send({ t: "send", cid, body: { kind: "text", text }, channel: ROOM, ...extra });
    const f = await os.next((x) => x.t === "ev" && x.ev.cid === cid);
    // 没回显说明消息没落库, 依赖它的 "不触发" 检查不能算通过
    if (!f) check(`消息落库并推回 (${text})`, false, { member: bs.frames.slice(-3), owner: os.frames.slice(-3) });
    return f?.ev;
  };
  const m1 = await say("今天发布 v2, 缓存键要改");
  const m2 = await say(`我的${SECRET_WORD}是多少`);
  const m3 = await say(`有事打 ${PHONE}`);
  const m4 = await say("发布前先看缓存命中率", { reply: m1?.seq });
  check("成员发出前文 (含引用)", !!m1 && !!m2 && !!m3 && m4?.reply?.seq === m1?.seq, { m1, m4, member: bs.frames.slice(-2) });

  // 2. 过滤器与令牌
  const filter = { id: "f-e2e", name: "隐私", v: 1, rules: [{ when: { text: SECRET_WORD }, do: "mask" }, { when: {}, do: "redact", pattern: "\\d{11}" }] };
  r = await api(PUT, `${V1}/ctx-filters/${filter.id}`, O, filter);
  check("写过滤器 (mask + redact)", r.status === 200, r);
  r = await api(PUT, `${V1}/ctx-filters/bad`, O, { id: "bad", name: "x", v: 1, rules: [{ when: {}, do: "mask" }] });
  check("没有命中条件的规则 400", r.status === 400, r);
  const solo = (await api(POST, `${V1}/chats`, O, { title: `主人自己的群 ${RUN}` })).data?.chat?.channel;
  r = await api(POST, `${V1}/ctx-grants`, B, { name: BOT, scope: { kind: "room", channel: solo }, perms: ["read"] });
  check("成员给看不到的群颁发 403", r.status === 403, r);
  const create = { name: BOT, scope: { kind: "room", channel: ROOM }, perms: ["read", "listen", "send"], filter: filter.id, mention: { mode: "list", users: [bobId] }, product: "codex" };
  r = await api(POST, `${V1}/ctx-grants`, O, create);
  check("颁发本地 Agent: 只回一句话接入", r.status === 200 && r.data?.token?.startsWith("hxc_") && r.data.grant?.id && r.data.grant.kind === "local" && /^帮我按照 \S+ 严格操作$/.test(r.data.prompt ?? ""), r);
  const T = r.data.token;
  const guide = await guideOf(r.data.prompt);
  const login = /hxaioa ctx login (\S+) (hxc_\S+)/.exec(guide.text);
  check("网页指引按产品给步骤, 带登录命令", guide.status === 200 && guide.text.includes("codex exec -") && login?.[2] === T, guide);
  const gid = r.data.grant.id;
  const BOT_ID = `ctx:${gid}`;
  check("重名 409", (await api(POST, `${V1}/ctx-grants`, O, create)).status === 409);
  const cloud = await api(POST, `${V1}/ctx-grants`, O, { kind: "cloud-user", name: `${BOT}-云`, scope: { kind: "room", channel: ROOM }, perms: ["read", "send"] });
  const cg = await guideOf(cloud.data?.prompt);
  check("用户触发的云 Agent: 一句话接入, 指引是服务端定义的那份", cloud.status === 200 && cloud.data.grant.kind === "cloud-user" && cg.status === 200 && cg.text.includes("用户触发模式") && !cg.text.includes("ctx listen"), cg);
  check("用户触发的云 Agent 不给 listen (400)", (await api(POST, `${V1}/ctx-grants`, O, { kind: "cloud-user", name: `${BOT}-云2`, scope: { kind: "room", channel: ROOM }, perms: ["read", "listen"] })).status === 400);
  check("吊销后网页指引 404", (await api("DELETE", `${V1}/ctx-grants/${cloud.data.grant.id}`, O)).status === 200 && (await guideOf(cloud.data.prompt)).status === 404);
  r = await api(GET, `${V1}/ctx-grants`, T);
  check("外接令牌不是登录凭证, 管不了令牌 (401)", r.status === 401, r);
  const agent = await api(POST, `${V1}/chats/${enc(ROOM)}/agents`, O, { name: "群助手", reads: [ROOM] });
  r = await api(GET, `${V1}/ctx-grants`, agent.data?.key);
  check("接入 key 管不了令牌 (403)", agent.status === 200 && r.status === 403, { agent: agent.status, r });
  check("查询串里的令牌不认 (401)", (await fetch(`${SERVER}${V1}/ctx/me?token=${T}`)).status === 401);

  // 3. 在读提示
  r = await api(GET, `${V1}/chats/${enc(ROOM)}/ctx`, B);
  const bot = r.data?.bots?.find((b) => b.id === BOT_ID);
  const DISPLAY = `${OWNER_DISPLAY}的${BOT}`;
  check("群里列出在读的机器人, 名字带颁发者前缀", r.status === 200 && bot?.name === DISPLAY && bot.issuer?.id === ownerId && bot.canMention === true, r.data);
  check("在读列表不泄露私有设置", !!bot && !("scope" in bot) && !("filter" in bot) && !("prefix" in bot), bot);

  // 4. CLI 登录与只读命令
  // 假 Agent 照网页指引里的那行登录
  let c = await cli("login", login[1], login[2]);
  check("ctx login", c.code === 0 && c.out.includes(BOT) && c.out.includes(gid), c);
  c = await cli("me", "--json");
  const me = c.code === 0 ? JSON.parse(c.out) : {};
  check("ctx me", me.id === gid && me.scope?.channel === ROOM && me.perms?.join() === "read,listen,send", c);
  c = await cli("rooms");
  check("ctx rooms", c.code === 0 && c.out.includes(ROOM), c);

  // 5. 监听: 没 @ 的, 机器人自己发的, 都不触发
  const l1 = listen();
  const quiet1 = await say("这条没有 @ 机器人");
  c = await cli("send", ROOM, "我自己 @ 自己", "--mention", BOT_ID);
  check("机器人发帖 (显式 @ 自己)", c.code === 0 && /#\d+/.test(c.out), c);
  check("没 @ 的消息与机器人自己的消息不触发", !!quiet1 && (await l1.exited(QUIET_MS)) === null, l1.st);

  // 6. 成员 @ 机器人: 引用 m4 (m4 又引用 m1), 触发包有触发, 引用链, 前文, 过滤器生效
  const trig = await say("@Codex 帮我看下发布要注意什么", { reply: m4?.seq, mentions: [BOT_ID] });
  check("成员 @ 机器人的消息落库", trig?.mentions?.includes(BOT_ID), trig);
  const code1 = await l1.exited(WAIT_MS * 2);
  const pkt = l1.st.out;
  check("@ 触发: listen 退出 0", code1 === 0, l1.st);
  check("触发包含触发消息", pkt.includes("## 触发") && pkt.includes(`#${trig?.seq}`) && pkt.includes("帮我看下发布"), pkt);
  check("触发包含引用链 (两层)", pkt.includes("## 引用链") && pkt.includes(`#${m4?.seq}`) && pkt.includes(`#${m1?.seq}`), pkt);
  check("触发包含前文", pkt.includes("## 前文") && pkt.includes("这条没有 @ 机器人") && pkt.includes(`#${m2?.seq}`), pkt);
  check("触发包里过滤器生效 (mask, redact)", !pkt.includes(SECRET_WORD) && !pkt.includes(PHONE) && pkt.includes("***"), pkt);
  check("前文含机器人自己发的帖子", pkt.includes("我自己 @ 自己"), pkt);

  // 7. 处理中: 触发送达后群里显示机器人输入中
  const typing = await os.next((f) => f.t === "presence" && f.channel === ROOM && f.typing?.some((t) => t.id === BOT_ID));
  const tEntry = typing?.typing?.find((t) => t.id === BOT_ID);
  check("触发送达后群里显示 \"处理中\"", !!tEntry && tEntry.name === DISPLAY, typing ?? os.frames.filter((f) => f.t === "presence"));

  // 8. read / thread / search
  c = await cli("read", ROOM);
  check("ctx read", c.code === 0 && c.out.includes(`#${trig?.seq}`) && !c.out.includes(PHONE) && !c.out.includes(SECRET_WORD), c);
  c = await cli("read", ROOM, "--json");
  const page = c.code === 0 ? JSON.parse(c.out) : {};
  const masked = page.messages?.find((m) => m.seq === m2?.seq);
  check("ctx read --json: mask 标 masked", masked?.masked === true && !masked.text.includes(SECRET_WORD), masked);
  c = await cli("thread", String(m4?.seq));
  check("ctx thread", c.code === 0 && c.out.includes(`#${m1?.seq}`) && c.out.includes(`#${trig?.seq}`), c);
  c = await cli("search", "缓存");
  check("ctx search 命中", c.code === 0 && c.out.includes(`#${m1?.seq}`) && c.out.includes(`#${m4?.seq}`), c);
  c = await cli("search", SECRET_WORD, "--json");
  check("search 搜不到被 mask 的正文", c.code === 0 && JSON.parse(c.out).messages.length === 0, c);
  c = await cli("search", PHONE, "--json");
  check("search 搜不到被 redact 的部分", c.code === 0 && JSON.parse(c.out).messages.length === 0, c);

  // 9. 回帖: 引用触发消息, 机器人来源, 颁发者前缀, 回帖清掉处理中
  c = await cli("send", ROOM, "看过了, 先确认缓存键", "--reply", String(trig?.seq));
  const replySeq = Number(/#(\d+)/.exec(c.out)?.[1]);
  check("ctx send --reply", c.code === 0 && replySeq > 0 && c.out.includes(`引用 #${trig?.seq}`), c);
  const ev = (await os.next((f) => f.t === "ev" && f.ev.seq === replySeq))?.ev;
  check("回帖推给群成员, 来源是 ctx 机器人", ev?.source?.id === BOT_ID && ev.source.type === "ctx" && ev.source.name === DISPLAY, ev);
  check("回帖引用触发消息, 自动 @ 被引用的人", ev?.reply?.seq === trig?.seq && ev.mentions?.includes(bobId), ev);
  const cleared = await os.next((f) => f.t === "presence" && f.channel === ROOM && !f.typing?.some((t) => t.id === BOT_ID) && os.frames.indexOf(f) > os.frames.indexOf(typing));
  check("回帖后 \"处理中\" 消失", !!cleared, os.frames.filter((f) => f.t === "presence").slice(-3));
  const hist = await messages(B);
  check("成员翻历史看得到回帖", hist.some((m) => m.seq === replySeq && textOf(m).includes("先确认缓存键")), hist.slice(-2));
  c = await cli("read", ROOM, "--json");
  const mine = (c.code === 0 ? JSON.parse(c.out) : {}).messages?.find((m) => m.seq === replySeq);
  check("ctx 视角里回帖标 bot", mine?.bot === true && mine.from === BOT_ID && mine.name === DISPLAY, mine);

  // 10. 不在 mention 名单的人 @ 不触发: 主人不在名单里但是颁发人, 也能触发 (名单 + 颁发人)
  // --exec: 触发包走 stdin, AIOA_CTX_SEQ / AIOA_CTX_ROOM 是触发消息与群
  const l2 = listen("--exec", 'cat; echo "SEQ=$AIOA_CTX_SEQ ROOM=$AIOA_CTX_ROOM"');
  const ocid = `o1-${RUN}`;
  os.send({ t: "send", cid: ocid, body: { kind: "text", text: "@Codex 主人也叫你" }, channel: ROOM, mentions: [BOT_ID] });
  const oev = (await os.next((f) => f.t === "ev" && f.ev.cid === ocid))?.ev;
  check("颁发人 @ 也触发, --exec 拿到触发包与环境变量", (await l2.exited(WAIT_MS * 2)) === 0 && l2.st.out.includes("主人也叫你") && l2.st.out.includes(`SEQ=${oev?.seq} ROOM=${ROOM}`), l2.st);
  r = await api("PATCH", `${V1}/ctx-grants/${gid}`, O, { mention: { mode: "self" } });
  check("改成只有颁发人能 @", r.status === 200 && r.data?.grant?.mention?.mode === "self", r);
  r = await api(GET, `${V1}/chats/${enc(ROOM)}/ctx`, B);
  check("成员的 canMention 变成 false", r.data?.bots?.find((b) => b.id === BOT_ID)?.canMention === false, r.data);
  const l3 = listen();
  const quiet3 = await say("@Codex 成员再叫一次", { mentions: [BOT_ID] });
  check("不在允许范围的 @ 不触发", quiet3?.mentions?.includes(BOT_ID) && (await l3.exited(QUIET_MS)) === null, l3.st);

  // 11. 吊销: 正在跑的 listen 退出 1, 之后 read / listen 都 401
  r = await api(DELETE, `${V1}/ctx-grants/${gid}`, O);
  check("吊销", r.status === 200 && r.data?.ok === true, r);
  // 服务端立刻发 4401 关闭帧; 本地 workerd 不收 TCP, CLI 见到关闭帧就退出, 不等 close (#482)
  const t3 = Date.now();
  const code3 = await l3.exited(REVOKE_WAIT_MS);
  check(`吊销后正在跑的 listen 退出 1 (${Date.now() - t3} ms)`, code3 === 1 && l3.st.err.includes("外接令牌无效"), l3.st);
  c = await cli("read", ROOM);
  check("吊销后 read 失败", c.code === 1 && /401|无效|过期/.test(c.err + c.out), c);
  const l4 = listen("--poll", "--wait", "2");
  check("吊销后 listen --poll 退出 1", (await l4.exited(WAIT_MS * 2)) === 1, l4.st);
  r = await fetch(`${SERVER}${V1}/ctx/me`, { headers: { Authorization: `Bearer ${T}` } });
  check("吊销后 /ctx/me 401", r.status === 401);
  r = await api(GET, `${V1}/chats/${enc(ROOM)}/ctx`, B);
  check("吊销后群里不再列出", r.status === 200 && !r.data?.bots?.some((b) => b.id === BOT_ID), r.data);

  for (const s of [os, bs]) s.ws.close();
} catch (e) {
  check("脚本异常", false, String(e?.stack ?? e));
} finally {
  killListeners();
  rmSync(HOME, { recursive: true, force: true });
  local?.stop();
}
console.log(failed ? `${failed} 项失败` : "全部通过");
process.exit(failed ? 1 : 0);
