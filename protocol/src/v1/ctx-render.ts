import { CTX_BUDGET_CHARS, CTX_DEFAULT_MAX_CHARS, CTX_FULL_CHARS, CTX_QUOTE_CHARS, type CtxMsg, type CtxTriggerPacket } from "./ctx";
import type { CtxFilesStamp } from "./scoped-files";
import type { CtxSharedStamp } from "./shared-context";
import { renderTopicCard } from "./topic";
import { ctxTurnFacts, ctxTurnTag } from "./ctx-turn";

export const CTX_ELLIPSIS = "…";
export const CTX_BOT_MARK = "[bot]";
export const CTX_TZ_OFFSET_MIN = 480;
const MIN_MS = 60_000;
const INDENT = "\n  ";

const BUNDLE_LABEL = "聊天记录";
// 图片与文件行带上取回命令 (#1047), 只在 ctx 文本输出里
const FILE_HANDLE = "file:";
const CTX_FILE_CMD = "hxaioa ctx file";

/** 一次调用内稳定的显示名: 不同发送人同名时后来者加 #2, #3。 */
export class CtxNames {
  private byFrom = new Map<string, string>();
  private count = new Map<string, number>();
  of(from: string, name: string): string {
    const key = `${from}\u0000${name}`;
    const hit = this.byFrom.get(key);
    if (hit) return hit;
    const n = (this.count.get(name) ?? 0) + 1;
    this.count.set(name, n);
    const out = n === 1 ? name : `${name}#${n}`;
    this.byFrom.set(key, out);
    return out;
  }
}

/** 换成去重后的显示名 (json 格式也用它)。 */
export function ctxDisplay(msgs: CtxMsg[], names = new CtxNames()): CtxMsg[] {
  return msgs.map((m) => {
    const out: CtxMsg = { ...m, name: names.of(m.from, m.name) };
    if (m.quote) out.quote = { ...m.quote, name: names.of(m.quote.from, m.quote.name) };
    if (m.bundle) out.bundle = { ...m.bundle, head: m.bundle.head.map((h) => ({ ...h, name: names.of(h.from, h.name) })) };
    return out;
  });
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** 截到 max 个字加省略号; max 为 0 (CTX_FULL_CHARS) 时全文 (#872)。 */
export const ctxClip = (s: string, max: number): string => {
  if (max <= CTX_FULL_CHARS) return s;
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max).join("")}${CTX_ELLIPSIS}` : s;
};

const pad = (n: number): string => String(n).padStart(2, "0");
function local(ts: number, offsetMin: number): { day: string; hm: string } {
  const d = new Date(ts + offsetMin * MIN_MS);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return { day, hm: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}

function body(m: CtxMsg, maxChars: number): string {
  const parts: string[] = [];
  if (m.bundle) {
    const first = m.bundle.head[0];
    const head = first ? `, 首条 "${ctxClip(oneLine(first.text), CTX_QUOTE_CHARS)}"` : "";
    parts.push(`[${BUNDLE_LABEL} ${m.bundle.count} 条${head} bundle:${m.seq}]`);
  } else if (m.attach) parts.push(`[${m.attach.type} ${oneLine(m.attach.summary)} ${m.attach.handle}]${m.attach.handle.startsWith(FILE_HANDLE) ? ` (取回: ${CTX_FILE_CMD} ${m.seq})` : ""}`);
  if (m.text) parts.push(ctxClip(m.text.trim(), maxChars).replace(/\n/g, INDENT));
  return parts.join(" ");
}

/** 单条: "#seq HH:MM 名字 [bot] [回合状态] ↩#q「摘要」: 正文"; 名字须已去重, 回合状态只回合卡有 (#2350)。 */
export function ctxLine(m: CtxMsg, opts: { maxChars?: number; tzOffsetMin?: number; now?: number } = {}): string {
  const offset = opts.tzOffsetMin ?? CTX_TZ_OFFSET_MIN;
  const { hm } = local(m.ts, offset);
  const bot = `${m.bot ? ` ${CTX_BOT_MARK}` : ""}${m.turn ? ` ${ctxTurnTag(m.turn, opts.now ?? Date.now(), offset)}` : ""}`;
  const quote = m.quote ? ` ↩#${m.quote.seq}「${ctxClip(oneLine(m.quote.text), CTX_QUOTE_CHARS)}」` : "";
  return `#${m.seq} ${hm} ${m.name}${bot}${quote}: ${body(m, opts.maxChars ?? CTX_DEFAULT_MAX_CHARS)}`;
}

export type CtxRenderOpts = { maxChars?: number; budget?: number; tzOffsetMin?: number; names?: CtxNames; now?: number };
export type CtxRendered = { text: string; cursor?: number; omitted: number; shown: CtxMsg[] };

// 同群的消息排在一起 (群按首次出现), 群内按 seq
function order(msgs: CtxMsg[]): CtxMsg[] {
  const rank = new Map<string, number>();
  for (const m of msgs) if (!rank.has(m.room)) rank.set(m.room, rank.size);
  return [...msgs].sort((a, b) => (rank.get(a.room) ?? 0) - (rank.get(b.room) ?? 0) || a.seq - b.seq);
}

function lines(msgs: CtxMsg[], opts: CtxRenderOpts): string[] {
  const offset = opts.tzOffsetMin ?? CTX_TZ_OFFSET_MIN;
  const out: string[] = [];
  let room: string | null = null;
  let day = "";
  for (const m of order(msgs)) {
    const d = local(m.ts, offset).day;
    if (m.room !== room || d !== day) out.push(`# ${m.roomName ?? m.room} · ${d}`);
    room = m.room;
    day = d;
    out.push(ctxLine(m, opts));
  }
  return out;
}

/** 渲染成纯文本: 略去撤回 / 删除的; 超出总字数时省略最早的, cursor 为保留部分最早一条的 seq。 */
export function renderCtx(msgs: CtxMsg[], opts: CtxRenderOpts = {}): CtxRendered {
  const budget = opts.budget ?? CTX_BUDGET_CHARS;
  const shown = ctxDisplay(msgs.filter((m) => !m.gone), opts.names);
  const byAge = [...shown].sort((a, b) => a.ts - b.ts || a.seq - b.seq);
  let start = 0;
  let text = lines(byAge, opts).join("\n");
  while (text.length > budget && start < byAge.length - 1) {
    start++;
    text = lines(byAge.slice(start), opts).join("\n");
  }
  const kept = byAge.slice(start);
  if (!start) return { text, omitted: 0, shown: kept };
  const cursor = Math.min(...kept.map((m) => m.seq));
  const tail = `${CTX_ELLIPSIS} 省略更早的 ${start} 条, 续读 anchor=${cursor}&before=${start}`;
  return { text: `${tail}\n${text}`, cursor, omitted: start, shown: kept };
}

/** 触发包首部的共享上下文行 (#2172): "shared=v<版本>.<指纹>" 给 CLI 认, 后半句给读包的 Agent; hxaioa ctx listen 已自动装载时这一行之前会多出装载结果。 */
export function ctxSharedLine(room: string, s: CtxSharedStamp): string {
  return `shared=v${s.rev}.${s.sha} 本群有共享上下文 (约束规章), 动手前装载: hxaioa ctx context ${room}`;
}

/** 触发包首部的作用域文件行 (#2263): "files=<指纹>" 给 CLI 认 (本地缓存的树指纹不同才同步), 后半句给读包的 Agent。 */
export function ctxFilesLine(room: string, s: CtxFilesStamp): string {
  return `files=${s.sha} 本群有作用域文件 (skill, 记忆, 文档, 规章), 动手前同步: hxaioa ctx space ${room}`;
}

/** 触发包: 头部 (群关联的 Git 项目, 本地令牌的护栏 guard, 议题卡), 触发消息, 引用链, 前文 (在议题里是议题内的消息), 末尾是点到的别的 Agent 的状态事实行 (#2350), 显示名在整包内一致。触发消息就是派的活, 总是全文 (#872); 引用链与前文按 maxChars。 */
export function renderCtxPacket(p: CtxTriggerPacket, opts: CtxRenderOpts = {}): string {
  const names = opts.names ?? new CtxNames();
  const part = (title: string, list: CtxMsg[], o: CtxRenderOpts = opts) => (list.length ? [`## ${title}`, renderCtx(list, { ...o, names }).text] : []);
  const head = [`cursor=${p.cursor}${p.gap ? " gap" : ""}${p.topic ? ` topic=${p.topic.id}` : ""}`, ...(p.repo ? [`repo=${p.repo}`] : []), ...(p.shared ? [ctxSharedLine(p.trigger.room, p.shared)] : []), ...(p.files ? [ctxFilesLine(p.trigger.room, p.files)] : []), ...(p.guard ? [`guard ${p.guard}`] : []), ...(p.topic ? [renderTopicCard(p.topic)] : [])];
  return [...head, ...part("触发", [p.trigger], { ...opts, maxChars: CTX_FULL_CHARS }), ...part("引用链", p.chain), ...part(p.topic ? "议题前文" : "前文", p.context), ...(p.peers?.length ? [ctxTurnFacts(p.peers, opts.now ?? Date.now(), opts.tzOffsetMin)] : [])].join("\n");
}
