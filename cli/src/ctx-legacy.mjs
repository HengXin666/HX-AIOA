// hxaioa ctx legacy (#1195): 旧收消息入口还有没有人用, 外接令牌 (要 read) 直接读, 不用主人令牌; 取 /ctx/legacy-use 一次, 不轮询
import { call } from "./http.mjs";
import { PATH_CTX_LEGACY_USE as PATH_LEGACY } from "./paths.gen.mjs";

// 来源 protocol/src/v1/presence.ts LEGACY_ENTRIES 与 LegacyUseSummary
export { PATH_LEGACY };
const LABEL = { ws: "role=chat 长连接", next: "GET /chat-agent/next", done: "POST /chat-agent/done", trigger: "POST /chat-agent/trigger" };
const ORDER = ["ws", "next", "done", "trigger"];
const out = (s) => process.stdout.write(`${s}\n`);
const utc = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

/** 一个入口一行: 次数, key 数, 最近一次, 连续为 0 的整日数与能否下线。 */
export function entryLine(e, s, days) {
  const last = s.last ? `, 最近 ${utc(s.last)} UTC` : "";
  return `  ${LABEL[e] ?? e} (${e}): ${s.n} 次 / ${s.keys} 把 key${last} | 连续 ${s.zero} 天为 0${s.ready ? ", 满 " + days + " 天可下线" : ` (下线要 ${days} 天)`}`;
}

export function legacyLines(r) {
  const head = `旧收消息入口调用 (近 ${r.days} 天, 计量起点 ${utc(r.since)} UTC, 截至 ${utc(r.at)} UTC):`;
  const daily = r.daily.length ? ["按天:", ...r.daily.map((d) => `  ${d.day}  ${ORDER.filter((e) => d.hits[e]).map((e) => `${e} ${d.hits[e]}`).join("  ")}`)] : ["按天: 窗口内没有调用"];
  const clients = r.clients.length ? ["客户端 (最近一次看到的版本):", ...r.clients.map((c) => `  ${c.keys} 把 key  ${c.skill ?? "-"} | ${c.ua ?? "-"} | ${c.entries.join(",")}`)] : [];
  return [head, ...ORDER.filter((e) => r.entries[e]).map((e) => entryLine(e, r.entries[e], r.days)), ...daily, ...clients].join("\n");
}

export const LEGACY_SUB = {
  async legacy(p, v) {
    const r = await call(p, "GET", PATH_LEGACY);
    out(v.json ? JSON.stringify(r, null, 2) : legacyLines(r));
  },
};

export const LEGACY_USAGE = `  hxaioa ctx legacy [--json]           旧收消息入口还有没有人用 (#1195, 要 read): role=chat 长连与 next/done/trigger 近 14 天次数, key 数, 连续为 0 的天数 (role=chat 满 14 天可下线), 按天合计与客户端版本; 只在跑时取一次`;
