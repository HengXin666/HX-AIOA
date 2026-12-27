// hxaioa ctx receipts (#1209): 回执监听观测, 每个桥接 Agent 一行: 谁在听, 回执 / 应回执回合 (#1228), 漏发的回合, 省下的等待, 在线订阅; 只在跑时取一次, 不轮询
import { PATH_CTX } from "./ctx-listen.mjs";
import { call } from "./http.mjs";
import { PATH_CTX_RECEIPT_STATS as PATH_RECEIPTS } from "./paths.gen.mjs";

// 来源 protocol/src/v1/turn-receipt.ts PATH_CTX_RECEIPT_STATS / receiptSavedText / receiptListenersText
export { PATH_RECEIPTS };
const MIN = 60_000;
const HOUR_MIN = 60;

const out = (s) => process.stdout.write(`${s}\n`);

export function savedText(ms) {
  const m = Math.round(ms / MIN);
  return m < HOUR_MIN ? `${m} 分` : `${Math.floor(m / HOUR_MIN)} 时 ${m % HOUR_MIN} 分`;
}

const who = (list) => list.map((l) => (l.via === "sub" ? `${l.name} (订阅中)` : `${l.name} (${l.receipts})`)).join(", ") || "-";

// missed 老服务端没有, 当空
const missedText = (a) => (a.missed?.length ? ` | 漏发 ${a.missed.map((s) => `#${s}`).join(", ")}` : "");

export function receiptLine(a) {
  return `${a.name} | 群 ${a.roomName} | 谁在听: ${who(a.listeners)} | 回执 ${a.receipts} / 应回执 ${a.turns}${missedText(a)} | 省下等待 ${savedText(a.savedMs)} | 在线订阅 ${a.live}`;
}

// 合计 (#1736 单一口径): 用服务端 totals (协议 receiptTotals), 与 Web / 安卓同一份; 老服务端没有时才本地加
export function totalLine(agents, totals) {
  const sum = (k) => agents.reduce((t, a) => t + a[k], 0);
  const t = totals ?? { listeners: new Set(agents.flatMap((a) => a.listeners.map((l) => l.id))).size, receipts: sum("receipts"), turns: sum("turns"), savedMs: sum("savedMs"), live: sum("live") };
  return `合计 (近 3 天, 回执上线起): ${t.listeners} 个在听, 回执 ${t.receipts} / 应回执 ${t.turns}, 省下等待 ${savedText(t.savedMs)}, 在线订阅 ${t.live}${unjudgedText(t.unjudged)}`;
}

// 没记判定的回合 (#1919, 同协议 receiptUnjudgedText / receiptUnjudgedEmptyText): 合计后写明不计; 窗口里只剩它们时空态也写明, 不说 "没有回合"
export const unjudgedText = (n) => (n ? `, 另有 ${n} 回合落定早于判定记录, 不计` : "");
export const unjudgedEmptyText = (n) => `近 3 天的 ${n} 个桥接回合都落定在判定记录上线前, 不计入回执覆盖率; 之后落定的回合才起算。`;
export const EMPTY = "(近 3 天读得到的群里没有应回执的桥接回合, 也没有挂着的订阅)";

// 可比的结论行 (#1736): 服务端算好的 quant 原样打, 一行一条
export const quantLines = (r) => (r.quant ?? []).map((q) => `对照: ${q.text}`);

export const receiptsText = (r) => (r.agents.length ? [...r.agents.map(receiptLine), totalLine(r.agents, r.totals), ...quantLines(r)].join("\n") : r.totals?.unjudged ? unjudgedEmptyText(r.totals.unjudged) : EMPTY);

export const RECEIPTS_SUB = {
  async receipts(p, v) {
    const r = await call(p, "GET", PATH_RECEIPTS);
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(receiptsText(r));
  },
};

// 无人干活对账送达簿 (#1918) 与回执监听同属桥接观测命令, 经这里一起交给 ctx.mjs
export { IDLE_SUB, IDLE_USAGE } from "./ctx-idle.mjs";
