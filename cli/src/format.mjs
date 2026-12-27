// 消息的人读格式: "#seq 时间 名字: 正文"; --json 时一行一条原样 Envelope
// 正文拼接来源 protocol/src/v1/event.ts 的 messageText, 改协议时两边一起改
export function textOf(ev) {
  const d = ev.data ?? {};
  if (ev.kind !== "report" && d.summary && d.title && d.summary.startsWith(d.title)) return d.summary.trim();
  return [d.title, d.summary].filter(Boolean).join("\n").trim();
}

// card: 这条在 Web 与安卓上收进了哪张回合卡的卡顶 (#28146, 见 turnAsks); 消息照常在, 只多一个标记
export function line(ev, card) {
  if (ev.deleted) return `#${ev.seq} [${ev.deleted.mode === "recall" ? "撤回" : "删除"}] 原消息 #${ev.deleted.seq}`;
  const who = ev.source?.name || ev.source?.id || "?";
  const reply = ev.reply ? ` (回复 #${ev.reply.seq})` : "";
  const folded = card ? ` [${ASK_FOLDED} #${card}]` : "";
  const time = new Date(ev.ts).toLocaleString("zh-CN", { hour12: false });
  return `#${ev.seq} ${time} ${who}${reply}${folded}: ${textOf(ev)}`;
}

// 多行正文缩进两格, 一条消息的首行总以 #seq 开头, 方便 grep -n "^#123"
export const block = (ev, card) => line(ev, card).replace(/\n/g, "\n  ");

export const ASK_FOLDED = "收进回合卡";
const CTX_PREFIX = "ctx:";
// 来源 protocol/src/v1/msg-conv.ts turnAsks (#28146), 改协议时两边一起改, 样例同 protocol/fixtures/msg-card/turn-asks.json:
// 回合卡 (带 face) 引用的那条是人发的, 且只 @ 了这一个 Agent 时, 两端把它画进卡顶; 返回 卡 seq -> 那条 seq
export function turnAsks(list) {
  const sorted = list.filter((m) => !m.deleted).sort((a, b) => a.seq - b.seq);
  const bySeq = new Map(sorted.map((m) => [m.seq, m]));
  const out = new Map();
  const taken = new Set();
  for (const c of sorted) {
    if (!c.turn || c.replySeq === undefined || taken.has(c.replySeq)) continue;
    const a = bySeq.get(c.replySeq);
    const at = [...new Set(a?.mentions ?? [])];
    if (!a || a.turn || a.from.startsWith(CTX_PREFIX) || at.length !== 1 || at[0] !== c.from) continue;
    out.set(c.seq, a.seq);
    taken.add(a.seq);
  }
  return out;
}

/** 消息 -> turnAsks 读的样子。 */
export const convOf = (ev) => ({ seq: ev.seq, from: ev.source?.id ?? "", ...(ev.mentions ? { mentions: ev.mentions } : {}), ...(ev.reply ? { replySeq: ev.reply.seq } : {}), ...(ev.deleted ? { deleted: true } : {}), ...(ev.data?.card?.face ? { turn: true } : {}) });

/** 每条收进了哪张回合卡: 那条 seq -> 卡 seq。 */
export function foldedInto(list) {
  const out = new Map();
  for (const [card, ask] of turnAsks(list.map(convOf))) out.set(ask, card);
  return out;
}

export function print(ev, json) {
  process.stdout.write(`${json ? JSON.stringify(ev) : line(ev)}\n`);
}

/** 是不是自己 (这把 key 的来源) 发的。 */
export const isMine = (ev, me) => !!me?.sourceId && ev.source?.id === me.sourceId;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** 相对时间: 刚刚 / N 分钟前 / N 小时前 / N 天前, 超过 30 天给日期。 */
export function ago(ts, now = Date.now()) {
  const d = Math.max(0, now - ts);
  if (d < MINUTE_MS) return "刚刚";
  if (d < HOUR_MS) return `${Math.floor(d / MINUTE_MS)} 分钟前`;
  if (d < DAY_MS) return `${Math.floor(d / HOUR_MS)} 小时前`;
  if (d < 30 * DAY_MS) return `${Math.floor(d / DAY_MS)} 天前`;
  return new Date(ts).toLocaleDateString("zh-CN");
}

/** ctx send 回包的 bare (#2063): 正文光秃 #号 而它是本群议题, 提示写 议题#N 才画胶囊 (stderr, 不拦)。 */
export function bareHint(bare) {
  if (!bare?.length) return;
  process.stderr.write(`提示: ${bare.map((n) => `#${n}`).join(" ")} 是本群议题, 光写 #号 两端画不成胶囊; 指议题请写 ${bare.map((n) => `议题#${n}`).join(" ")} (光秃号只当消息号)\n`);
}
