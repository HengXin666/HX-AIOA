#!/usr/bin/env node
// 议题 state 一次性回填 (#2423, LoLi-PR L2; 回滚与复核 #2540): 结构化字段上线前的老议题没有 state, 用下线前的 "现在" 文本判定推一次写成字段;
// 写完系统只读 state, 不再解析 "现在"。旧判定 (原 server/src/ctx/idle-watch.ts idleWaitOf, #27783 #28936) 只留在这个脚本里, 不进 src。
//
// 用法: node tools/topic-state-backfill.mjs [--room <群>]... [--owner-name <主人显示名>] [--doing] [--json] [--apply [--journal <文件>]]
//       node tools/topic-state-backfill.mjs --rollback <回滚日志> [--apply]
//   默认只预演 (列出每个议题会写什么与数量), 加 --apply 才 PATCH; 已有 state 的跳过, 写前再读一次该议题, 期间被别人写了 state 也跳过, 重跑安全
//   --apply 每写成一个追加一行回滚日志 (JSONL: 群, 议题, 写前, 写后), 默认 $XDG_STATE_HOME/hxaioa/topic-state-backfill/<时刻>.jsonl
//   --rollback 按日志还原: 只还原当前仍是本脚本写的值的议题; state 没法清空, 写前为空的还原成 doing (对账读 state 时 doing 与空同样不算在等主人)
//   登录取 hxaioa CLI 的外接令牌 (同 hxaioa ctx: AIOA_CTX_SERVER / AIOA_CTX_TOKEN 优先, 否则 HXAIOA_CTX_PROFILE 或 default 档); 预演要 read, 写要 send
//   --room 不给时取令牌读得到的所有群 (GET /api/v1/ctx/rooms)
//   --doing 没写明在等主人的进行中议题也写 state=doing (默认不写, 留空两端显示 "未填", 对账照常判)
//   映射: 旧判定 review → wait_owner, external → wait_external (与 topic.wait.of 的 core 读法一一对应)
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { call, enc } from "../cli/src/http.mjs";
import { ctxProfile } from "../cli/src/ctx.mjs";

const OWNER = "主人";
// 回滚时写前为空的还原成这个 (state 不能清空)
export const ROLLBACK_EMPTY = "doing";
const JOURNAL_V = 1;
// ---- 旧判定原样搬来 (只在本脚本) ----
const REVIEW_WORD = "(?:评审|决策|点头|拍板|验收|审阅|过目|看图|review)";
const NOT = "(?<!不用|无需|无须|不必|不|别)";
const BRACKET_RE = /【([^】]{1,40})】/g;
const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 下线前的 idleWaitOf: 议题卡 "现在" 写明在等主人给 review / external, 否则 null。 */
export function legacyWaitOf(now, owner = OWNER) {
  if (!now?.trim()) return null;
  const who = `(?:${[...new Set([owner, OWNER])].map(esc).join("|")})`;
  const review = new RegExp(`${NOT}(?:待|等)\\s*(?:${who}\\s*)?(?:本人\\s*)?${REVIEW_WORD}`, "i");
  const ownerWait = new RegExp(`(?:等|待)\\s*${who}`);
  for (const [, mark] of now.matchAll(BRACKET_RE)) {
    if (review.test(mark)) return "review";
    if (ownerWait.test(mark) || /本人|外部动作/.test(mark)) return "external";
  }
  if (review.test(now)) return "review";
  const plain = new RegExp(`(?:等|待)\\s*${who}\\s*(?:本人)?\\s*(\\S{0,8})`).exec(now);
  if (!plain) return null;
  return /^(?:评审|决策|点头|拍板|确认|定)/.test(plain[1] ?? "") ? "review" : "external";
}
// ---- 旧判定结束 ----

const STATE_OF = { review: "wait_owner", external: "wait_external" };

/** 一个进行中议题该写的 state; 已有 state 或不用写给 null。 */
export function backfillState(t, owner = OWNER, doing = false) {
  if (t.status !== "open" || t.state) return null;
  const w = legacyWaitOf(t.card?.now, owner);
  return w ? STATE_OF[w] : doing ? "doing" : null;
}

/** 一个群要写哪些: items 每个议题一项, open 进行中的, had 已有 state 的。 */
export function planRoom(room, topics, o = {}) {
  const open = topics.filter((t) => t.status === "open");
  const items = open.flatMap((t) => {
    const state = backfillState(t, o.owner ?? OWNER, !!o.doing);
    return state ? [{ room, id: t.id, title: t.title ?? "", state, now: t.card?.now ?? "" }] : [];
  });
  return { items, open: open.length, had: open.filter((t) => t.state).length };
}

/** 数量汇总: 每群每种 state 几个, 合计。 */
export function summaryOf(plans) {
  const rooms = {};
  const states = {};
  for (const p of plans)
    for (const i of p.items) {
      (rooms[i.room] ??= {})[i.state] = (rooms[i.room][i.state] ?? 0) + 1;
      states[i.state] = (states[i.state] ?? 0) + 1;
    }
  return { total: plans.reduce((n, p) => n + p.items.length, 0), open: plans.reduce((n, p) => n + p.open, 0), had: plans.reduce((n, p) => n + p.had, 0), states, rooms };
}

export const journalLine = (i, at) => ({ v: JOURNAL_V, at, room: i.room, id: i.id, title: i.title, before: null, after: i.state });

/** 回滚一行该写回什么: 当前不是本脚本写的值 (被人改过, 已结束, 不在了) 给 null。 */
export function rollbackTarget(line, cur) {
  if (!cur || cur.status !== "open" || cur.state !== line.after) return null;
  return line.before ?? ROLLBACK_EMPTY;
}

export const parseJournal = (text) =>
  text
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .filter((l) => l.v === JOURNAL_V && l.room && Number.isInteger(l.id) && l.after);

/** 回填: api 给 rooms / topics(room) / topic(id) / patch(id, body); 只有 o.apply 才复核后写, 每写成一个交给 o.record。 */
export async function runBackfill(api, o, log = console.log) {
  const rooms = o.rooms?.length ? o.rooms : await api.rooms();
  const plans = [];
  let wrote = 0;
  let raced = 0;
  for (const room of rooms) {
    const p = planRoom(room, await api.topics(room), o);
    plans.push(p);
    for (const i of p.items) {
      const line = `${room} #${i.id}「${i.title}」 state=${i.state}  现在: ${i.now.replace(/\s+/g, " ").slice(0, 60)}`;
      if (!o.apply) {
        if (!o.json) log(`预演 ${line}`);
        continue;
      }
      const cur = await api.topic(i.id);
      if (!cur || cur.status !== "open" || cur.state) {
        raced++;
        log(`跳过 ${room} #${i.id}: 写前复核时已有 state 或已结束`);
        continue;
      }
      await api.patch(i.id, { state: i.state });
      o.record?.(journalLine(i, Date.now()));
      wrote++;
      log(`写 ${line}`);
    }
  }
  return { ...summaryOf(plans), apply: !!o.apply, wrote, raced };
}

/** 按回滚日志还原: 默认预演, o.apply 才写。 */
export async function runRollback(api, lines, o, log = console.log) {
  let would = 0;
  let wrote = 0;
  let skipped = 0;
  for (const l of lines) {
    const to = rollbackTarget(l, await api.topic(l.id));
    if (!to) {
      skipped++;
      log(`跳过 ${l.room} #${l.id}: 当前 state 不是回填写的 ${l.after}`);
      continue;
    }
    would++;
    if (o.apply) {
      await api.patch(l.id, { state: to });
      wrote++;
    }
    log(`${o.apply ? "还原" : "预演还原"} ${l.room} #${l.id}「${l.title}」 ${l.after} → ${to}`);
  }
  return { lines: lines.length, would, wrote, skipped, apply: !!o.apply };
}

export function defaultJournal(now = new Date(), env = process.env) {
  const base = env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  return join(base, "hxaioa", "topic-state-backfill", `${now.toISOString().replace(/[:.]/g, "-")}.jsonl`);
}

export function args(argv) {
  const o = { rooms: [], owner: OWNER, doing: false, apply: false, json: false, journal: "", rollback: "", selfTest: false };
  const val = (i) => {
    if (argv[i] === undefined || argv[i].startsWith("--")) throw new Error(`${argv[i - 1]} 后面要跟值`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--room") o.rooms.push(val(++i));
    else if (a === "--owner-name") o.owner = val(++i);
    else if (a === "--journal") o.journal = val(++i);
    else if (a === "--rollback") o.rollback = val(++i);
    else if (a === "--doing") o.doing = true;
    else if (a === "--apply") o.apply = true;
    else if (a === "--json") o.json = true;
    else if (a === "--self-test") o.selfTest = true;
    else throw new Error(`不认识的参数 ${a}`);
  }
  return o;
}

const cfgOf = () => {
  const p = ctxProfile({ "no-relay": true });
  if (!p.server || !p.key) throw new Error("还没登录外接令牌: 先 hxaioa ctx login, 或设 AIOA_CTX_SERVER 与 AIOA_CTX_TOKEN");
  return p;
};

/** 读接口的 JSON 字段: 没带 format=json 时 rooms / topics 接口回文本, call 把它当 { error } 交回; 缺字段就报错, 不当空 (当空会预演恒 0, 回滚全跳过)。 */
export function field(data, key, what) {
  if (data && typeof data === "object" && key in data) return data[key];
  const got = typeof data?.error === "string" ? data.error : JSON.stringify(data ?? null);
  throw new Error(`${what} 回的不是 JSON (缺 ${key}): ${String(got).slice(0, 80)}`);
}

/** 真服务端: 外接令牌的议题接口; 读一律带 format=json。 */
export function ctxApi(cfg, c = call) {
  const get = async (path, key) => field(await c(cfg, "GET", path), key, `GET ${path}`);
  return {
    rooms: async () => ((await get("/api/v1/ctx/rooms?format=json", "rooms")) ?? []).map((r) => r.room),
    topics: async (room) => (await get(`/api/v1/ctx/topics?room=${enc(room)}&format=json`, "topics")) ?? [],
    topic: async (id) => (await get(`/api/v1/ctx/topics/${id}?limit=1&format=json`, "topic")) ?? null,
    patch: (id, body) => c(cfg, "PATCH", `/api/v1/ctx/topics/${id}`, body),
  };
}

function selfTest() {
  const cases = [
    ["【待评审】PR 已开", "Heng_Xin", "review"],
    ["等 Heng_Xin 注册 bgm OAuth 应用", "Heng_Xin", "external"],
    ["不用等评审, 继续写", "Heng_Xin", null],
    ["【评审件·待出图】", "Heng_Xin", null],
    ["", "Heng_Xin", null],
  ];
  for (const [now, owner, want] of cases) if (legacyWaitOf(now, owner) !== want) throw new Error(`自测没过: ${now} → ${legacyWaitOf(now, owner)}, 应为 ${want}`);
  if (backfillState({ status: "open", state: "doing", card: { now: "【待评审】" } }) !== null) throw new Error("自测没过: 已有 state 应跳过");
  if (backfillState({ status: "open", card: { now: "x" } }, OWNER, true) !== "doing") throw new Error("自测没过: --doing");
  if (rollbackTarget({ after: "wait_owner", before: null }, { status: "open", state: "wait_owner" }) !== ROLLBACK_EMPTY) throw new Error("自测没过: 回滚");
  console.log("自测通过");
}

async function main() {
  const o = args(process.argv.slice(2));
  if (o.selfTest) return selfTest();
  const api = ctxApi(cfgOf());
  const say = o.json ? () => {} : console.log;
  if (o.rollback) {
    const r = await runRollback(api, parseJournal(readFileSync(o.rollback, "utf8")), o, say);
    return o.json ? console.log(JSON.stringify(r)) : console.log(`${o.apply ? "已还原" : "预演: 会还原"} ${o.apply ? r.wrote : r.would} 个, 跳过 ${r.skipped} 个${o.apply ? "" : " (加 --apply 才写)"}`);
  }
  let journal = "";
  if (o.apply) {
    journal = o.journal || defaultJournal();
    mkdirSync(dirname(journal), { recursive: true, mode: 0o700 });
    o.record = (l) => appendFileSync(journal, `${JSON.stringify(l)}\n`, { mode: 0o600 });
  }
  const r = await runBackfill(api, o, say);
  if (o.json) return console.log(JSON.stringify({ ...r, journal: journal || undefined }));
  const by = Object.entries(r.states).map(([s, n]) => `${s} ${n}`).join(", ") || "无";
  console.log(`${o.apply ? `已写 ${r.wrote}` : `预演: 会写 ${r.total}`} 个议题 (${by}); 进行中 ${r.open} 个, 已有 state ${r.had} 个${o.apply ? `, 复核跳过 ${r.raced} 个, 回滚日志 ${journal}` : " (加 --apply 才写)"}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
