// hxaioa ctx receipts (#1209): 回执监听观测, 每个桥接 Agent 一行: 谁在听, 回执数, 落定回合, 省下的等待, 在线订阅; 只在跑时取一次, 不轮询
import { PATH_CTX } from "./ctx-listen.mjs";
import { call } from "./http.mjs";

// 来源 protocol/src/v1/turn-receipt.ts PATH_CTX_RECEIPT_STATS / receiptSavedText / receiptListenersText
export const PATH_RECEIPTS = `${PATH_CTX}/receipts/stats`;
const MIN = 60_000;
const HOUR_MIN = 60;

const out = (s) => process.stdout.write(`${s}\n`);

export function savedText(ms) {
  const m = Math.round(ms / MIN);
  return m < HOUR_MIN ? `${m} 分` : `${Math.floor(m / HOUR_MIN)} 时 ${m % HOUR_MIN} 分`;
}

const who = (list) => list.map((l) => (l.via === "sub" ? `${l.name} (订阅中)` : `${l.name} (${l.receipts})`)).join(", ") || "-";

export function receiptLine(a) {
  return `${a.name} | 群 ${a.roomName} | 谁在听: ${who(a.listeners)} | 回执 ${a.receipts} / 落定 ${a.turns} | 省下等待 ${savedText(a.savedMs)} | 在线订阅 ${a.live}`;
}

export function totalLine(agents) {
  const n = new Set(agents.flatMap((a) => a.listeners.map((l) => l.id))).size;
  const sum = (k) => agents.reduce((t, a) => t + a[k], 0);
  return `合计 (近 3 天): ${n} 个在听, 回执 ${sum("receipts")} / 落定 ${sum("turns")}, 省下等待 ${savedText(sum("savedMs"))}, 在线订阅 ${sum("live")}`;
}

export const RECEIPTS_SUB = {
  async receipts(p, v) {
    const r = await call(p, "GET", PATH_RECEIPTS);
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(r.agents.length ? [...r.agents.map(receiptLine), totalLine(r.agents)].join("\n") : "(近 3 天读得到的群里没有桥接回合, 也没有挂着的订阅)");
  },
};
