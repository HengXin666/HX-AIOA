import {
  CTX_MASK_TEXT,
  CTX_REDACT_TEXT,
  type CtxFilter,
  type CtxMatch,
  type CtxMatchKind,
  type CtxMsg,
  type CtxMsgKind,
  type CtxRule,
  type CtxRuleDraft,
} from "./ctx";
import type { CtxBundleItem, CtxQuote } from "./ctx-msg";

export const CTX_ALIAS_PREFIX = "alias:";

const MATCH_KIND: Record<CtxMsgKind, CtxMatchKind> = {
  text: "text",
  image: "file",
  file: "file",
  card: "card",
  feed: "card",
  mail: "card",
  bundle: "bundle",
};
export const ctxMatchKind = (k: CtxMsgKind): CtxMatchKind => MATCH_KIND[k];

// 过滤器里的正则不可信: 写错的当不命中, 编译结果按源码缓存
const reCache = new Map<string, RegExp | null>();
function re(src: string, flags: string): RegExp | null {
  const key = `${flags}/${src}`;
  if (reCache.has(key)) return reCache.get(key) ?? null;
  let out: RegExp | null = null;
  try {
    out = new RegExp(src, flags);
  } catch {
    out = null;
  }
  reCache.set(key, out);
  return out;
}

type Subject = { from: string; room: string; kind: CtxMsgKind; text: string };

export function ctxMatches(when: CtxMatch, m: Subject): boolean {
  if (when.from?.length && !when.from.includes(m.from)) return false;
  if (when.rooms?.length && !when.rooms.includes(m.room)) return false;
  if (when.kinds?.length && !when.kinds.includes(ctxMatchKind(m.kind))) return false;
  if (when.text !== undefined) {
    const r = re(when.text, "u");
    if (!r || !r.test(m.text)) return false;
  }
  return true;
}

export const CTX_ERR_NO_MATCH = "至少要一个命中条件, 不然每条消息都会被改";
export const CTX_ERR_REDACT_EMPTY = "打码要写匹配的片段";
export const CTX_ERR_REDACT_BLANK = "打码的正则不能匹配空内容";
export const CTX_ERR_ALIAS_EMPTY = "换名字要写新名字";
export const ctxErrRegex = (src: string) => `正则写错了: ${src}`;

// 能匹配空串的正文条件等于不限
const hitsEmpty = (src: string) => re(src, "u")?.test("") ?? false;
const hasMatch = (w: CtxMatch) => !!(w.from?.length || w.rooms?.length || w.kinds?.length || (w.text !== undefined && !hitsEmpty(w.text)));

/** 规则存不进去的原因, 空串表示可以存; 没有条件的丢弃 / 屏蔽 / 换名字, 或匹配空串的打码, 会改掉每一条消息。 */
export function ctxRuleProblem(r: CtxRuleDraft): string {
  for (const src of [r.when.text, r.do === "redact" ? r.pattern : undefined]) if (src && !re(src, "u")) return ctxErrRegex(src);
  if (r.do === "redact") return !r.pattern ? CTX_ERR_REDACT_EMPTY : hitsEmpty(r.pattern) ? CTX_ERR_REDACT_BLANK : "";
  if (r.do === "alias" && !r.as.trim()) return CTX_ERR_ALIAS_EMPTY;
  return hasMatch(r.when) ? "" : CTX_ERR_NO_MATCH;
}

export const isCtxRule = (r: CtxRuleDraft): r is CtxRule => !ctxRuleProblem(r);

const redact = (text: string, rule: Extract<CtxRule, { do: "redact" }>): string => {
  const r = re(rule.pattern, "gu");
  return r ? text.replace(r, rule.with ?? CTX_REDACT_TEXT) : text;
};

type Outcome = { drop: true } | { drop: false; mask?: string; name?: string; from?: string; edits: Extract<CtxRule, { do: "redact" }>[] };

// 按顺序跑一遍规则: drop / mask 命中即停, redact / alias 叠加
function judge(rules: CtxRule[], m: Subject): Outcome {
  const out: Outcome = { drop: false, edits: [] };
  for (const rule of rules) {
    if (!ctxMatches(rule.when, m)) continue;
    if (rule.do === "drop") return { drop: true };
    if (rule.do === "mask") return { ...out, mask: rule.with ?? CTX_MASK_TEXT };
    if (rule.do === "alias") {
      out.name = rule.as;
      out.from = `${CTX_ALIAS_PREFIX}${rule.as}`;
    } else out.edits.push(rule);
  }
  return out;
}

const applyEdits = (text: string, o: Extract<Outcome, { drop: false }>): string =>
  o.mask ?? o.edits.reduce((t, r) => redact(t, r), text);

function filterQuote(q: CtxQuote, room: string, rules: CtxRule[]): CtxQuote | undefined {
  const o = judge(rules, { from: q.from, room, kind: "text", text: q.text });
  if (o.drop) return undefined;
  return { seq: q.seq, from: o.from ?? q.from, name: o.name ?? q.name, text: applyEdits(q.text, o) };
}

function filterItem(it: CtxBundleItem, room: string, rules: CtxRule[]): CtxBundleItem | null {
  const o = judge(rules, { from: it.from, room, kind: "text", text: it.text });
  if (o.drop) return null;
  return { from: o.from ?? it.from, name: o.name ?? it.name, text: applyEdits(it.text, o) };
}

/** 过一遍过滤器: 返回 null 表示整条去掉; 引用摘要与合并转发摘要按各自的发送人再过一遍, 不漏内容。 */
export function applyCtxFilter(msg: CtxMsg, filter: CtxFilter | undefined | null): CtxMsg | null {
  const rules = filter?.rules ?? [];
  if (!rules.length) return msg;
  const o = judge(rules, msg);
  if (o.drop) return null;
  const base: CtxMsg = { ...msg, from: o.from ?? msg.from, name: o.name ?? msg.name };
  if (o.mask !== undefined) {
    const { quote: _q, attach: _a, bundle: _b, ...rest } = base;
    return { ...rest, kind: "text", text: o.mask, masked: true };
  }
  const out: CtxMsg = { ...base, text: applyEdits(msg.text, o) };
  if (msg.attach) out.attach = { ...msg.attach, summary: applyEdits(msg.attach.summary, o) };
  if (msg.quote) {
    const q = filterQuote(msg.quote, msg.room, rules);
    if (q) out.quote = q;
    else delete out.quote;
  }
  if (msg.bundle) {
    const room = msg.bundle.room ?? msg.room;
    const head = msg.bundle.head.map((it) => filterItem(it, room, rules));
    const kept = head.filter((it): it is CtxBundleItem => it !== null);
    out.bundle = { ...msg.bundle, count: Math.max(0, msg.bundle.count - (head.length - kept.length)), head: kept };
  }
  return out;
}

/** 批量过滤, 保持顺序。 */
export function applyCtxFilterAll(msgs: CtxMsg[], filter: CtxFilter | undefined | null): CtxMsg[] {
  const out: CtxMsg[] = [];
  for (const m of msgs) {
    const f = applyCtxFilter(m, filter);
    if (f) out.push(f);
  }
  return out;
}
