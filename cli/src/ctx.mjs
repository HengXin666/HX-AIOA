// hxaioa ctx: 外接令牌 (#266), 给外部编程 Agent 查过滤后的聊天上下文, 阻塞等 @, 回帖
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { ctxPath, loadCtx, saveCtx } from "./config.mjs";
import { ApiError, call, enc } from "./http.mjs";

const PATH_CTX = "/api/v1/ctx";
const FORMAT_TEXT = "text";
const FORMAT_JSON = "json";
const DEFAULT_WAIT_S = 25;
const EXIT_TIMEOUT = 2;
// 服务端没挂起就回了空 (如 wait=0) 时歇一下, 防止空转刷满限流
const IDLE_GAP_MS = 1000;
const NOT_LOGGED = "还没登录: 先运行 hxaioa ctx login <服务地址> <hxc_令牌>";

const USAGE = `用法:
  hxaioa ctx login <服务地址> <hxc_令牌>
  hxaioa ctx me | rooms
  hxaioa ctx read <群> [--around seq|时间] [--before n] [--after n] [--limit n]
  hxaioa ctx thread <seq> [--around n] | bundle <seq>
  hxaioa ctx search <关键词> [--room 群] [--from 名字] [--has file] [--after 时间] [--before 时间] [--days n] [--limit n]
  hxaioa ctx listen [--exec 命令] [--wait 秒] [--timeout 秒]
  hxaioa ctx send <群> <文字|-> [--reply seq]
  通用: --json 结构化输出, --profile 名字 多个令牌分开存`;

const num = (v) => (v === undefined ? undefined : Number.parseInt(String(v).replace(/^#/, ""), 10));
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const note = (s) => process.stderr.write(`${s}\n`);

function need(v, what) {
  if (v === undefined || v === "") throw new ApiError(0, `缺少${what}\n${USAGE}`);
  return v;
}

function seqArg(v) {
  const n = num(need(v, " seq"));
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(0, "seq 要是正整数");
  return n;
}

/** 当前配置档: 环境变量 AIOA_CTX_SERVER / AIOA_CTX_TOKEN 优先, 其次 ctx.json 里的 profile。 */
export function ctxProfile(v) {
  const name = v.profile || process.env.HXAIOA_CTX_PROFILE || "default";
  const p = loadCtx().profiles?.[name] ?? {};
  const server = (process.env.AIOA_CTX_SERVER || p.server || "").replace(/\/+$/, "");
  return { name, server, key: process.env.AIOA_CTX_TOKEN || p.token || "", cursor: p.cursor };
}

function saveProfile(name, patch) {
  const c = loadCtx();
  const profiles = { ...(c.profiles ?? {}) };
  profiles[name] = { ...(profiles[name] ?? {}), ...patch };
  saveCtx({ ...c, profiles });
}

function query(params) {
  const q = Object.entries(params).filter(([, x]) => x !== undefined && x !== "");
  return q.length ? `?${q.map(([k, x]) => `${k}=${enc(String(x))}`).join("&")}` : "";
}

function ready(p) {
  if (!p.server || !p.key) throw new ApiError(0, NOT_LOGGED);
  return p;
}

async function get(p, v, path, params = {}) {
  ready(p);
  return call(p, "GET", `${PATH_CTX}${path}${query({ ...params, format: v.json ? FORMAT_JSON : FORMAT_TEXT })}`);
}

const json = (r) => out(JSON.stringify(r, null, 2));

function show(r, v) {
  if (v.json) return json(r);
  out(r.text ?? JSON.stringify(r, null, 2));
}

function moreHint(r, v, room) {
  if (v.json || !r.more) return;
  if (r.more.before) note(`更早还有: hxaioa ctx read ${room} --around ${r.more.before} --before ${num(v.limit) ?? 50}`);
  if (r.more.after) note(`更晚还有: hxaioa ctx read ${room} --around ${r.more.after} --after ${num(v.limit) ?? 50}`);
}

function meLine(me) {
  const s = me.scope ?? {};
  const scope = `${s.kind ?? "?"} ${s.id ?? s.channel ?? ""}`.trim();
  const exp = me.expires ? new Date(me.expires).toLocaleString("zh-CN", { hour12: false }) : "?";
  return `${me.name} (${me.id}${me.issuer ? `, ${me.issuer} 颁发` : ""}) 范围 ${scope} 权限 ${(me.perms ?? []).join(",")} 到期 ${exp} head #${me.head}`;
}

const SUB = {
  async login(p, v, [server, token]) {
    need(server, "服务地址");
    need(token, "令牌");
    const next = { ...p, server: server.replace(/\/+$/, ""), key: token };
    const me = await call(next, "GET", `${PATH_CTX}/me`);
    saveProfile(p.name, { server: next.server, token, id: me.id, name: me.name, cursor: me.head });
    out(`已登录外接令牌: ${meLine(me)}\n配置存在 ${ctxPath} (档 ${p.name}), 监听从 #${me.head} 之后开始`);
  },
  async me(p, v) {
    const me = await get(p, v, "/me");
    if (v.json) return json(me);
    out(meLine(me));
  },
  rooms: async (p, v) => show(await get(p, v, "/rooms"), v),
  async read(p, v, [room]) {
    need(room, "群");
    const r = await get(p, v, "/messages", { room, anchor: v.around, before: num(v.before), after: num(v.after), limit: num(v.limit) });
    show(r, v);
    moreHint(r, v, room);
  },
  thread: async (p, v, [seq]) => show(await get(p, v, `/thread/${seqArg(seq)}`, { around: num(v.around) }), v),
  bundle: async (p, v, [seq]) => show(await get(p, v, `/bundle/${seqArg(seq)}`), v),
  async search(p, v, words) {
    const q = words.join(" ");
    const r = await get(p, v, "/search", { q, room: v.room, from: v.from, has: v.has, after: v.after, before: v.before, days: num(v.days), limit: num(v.limit) });
    show(r, v);
    if (!v.json && r.truncated) note(`扫描到上限停了 (扫了 ${r.scanned} 条), 缩小 --days 或加 --room 再搜`);
  },
  async send(p, v, [room, text]) {
    need(room, "群");
    const body = { room, text: text === "-" || text === undefined ? readFileSync(0, "utf8") : text };
    if (v.reply) body.reply = seqArg(v.reply);
    const r = await call(ready(p), "POST", `${PATH_CTX}/send`, body);
    if (v.json) return json(r);
    out(`已发送 #${r.seq}${body.reply ? ` (引用 #${body.reply})` : ""}`);
  },
  listen: (p, v) => listen(p, v),
};

const GAP_NOTICE = "注意: 离线期间消息太多, 只补了最近一段里的触发, 更早的可能漏了; 需要时用 hxaioa ctx read / search 补看。";

function packetText(pk, v, gap) {
  if (v.json) return JSON.stringify(gap ? { ...pk, gap: true } : pk);
  return gap ? `${GAP_NOTICE}\n\n${pk.text ?? JSON.stringify(pk)}` : pk.text ?? JSON.stringify(pk);
}

function runExec(cmd, pk, input) {
  const env = { ...process.env, AIOA_CTX_SEQ: String(pk.seq ?? pk.trigger?.seq ?? ""), AIOA_CTX_ROOM: pk.room ?? pk.trigger?.room ?? "" };
  return new Promise((resolve) => {
    const c = spawn(cmd, { shell: true, env, stdio: ["pipe", "inherit", "inherit"] });
    c.on("error", () => resolve(1));
    c.on("close", (code) => resolve(code ?? 1));
    c.stdin.on("error", () => {});
    c.stdin.end(input);
  });
}

/** 阻塞到有触发: 打印触发包 (或交给 --exec) 后才把游标记到本地; 退出码 0 有触发, 2 --timeout 到了, 其它为 --exec 的退出码。 */
async function listen(p, v) {
  const wait = num(v.wait) ?? DEFAULT_WAIT_S;
  const deadline = v.timeout ? Date.now() + num(v.timeout) * 1000 : Infinity;
  let cursor = p.cursor;
  let gap = false;
  for (;;) {
    const left = Math.ceil((deadline - Date.now()) / 1000);
    if (left <= 0) return EXIT_TIMEOUT;
    const t0 = Date.now();
    const r = await get(p, v, "/listen", { cursor, wait: Math.min(wait, left) });
    if (r.gap && !gap) note(GAP_NOTICE);
    gap = gap || !!r.gap;
    const list = r.triggers ?? [];
    if (!list.length) {
      cursor = r.cursor ?? cursor;
      saveProfile(p.name, { cursor });
      const spent = Date.now() - t0;
      if (spent < IDLE_GAP_MS) await new Promise((res) => setTimeout(res, IDLE_GAP_MS - spent));
      continue;
    }
    let code = 0;
    for (const pk of list) {
      const input = packetText(pk, v, gap);
      if (v.exec) code = (await runExec(v.exec, pk, `${input}\n`)) || code;
      else out(`${input}\n`);
      gap = false;
    }
    saveProfile(p.name, { cursor: r.cursor ?? cursor });
    return code;
  }
}

export async function ctx(v, [sub, ...args]) {
  if (!sub || !SUB[sub]) return out(USAGE);
  return SUB[sub](ctxProfile(v), v, args);
}
