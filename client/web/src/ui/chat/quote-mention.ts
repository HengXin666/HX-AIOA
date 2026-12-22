import { CTX_MENTION_PREFIX, MENTION_AGENT_PREFIX, USER_SOURCE_PREFIX, chainAgent, type ChainMsg } from "@hx-aioa/protocol";

// 输入框里的一个 @: 文字 "@名字" 与发出去的目标 id (账号 id, agent:<keyId>, ctx:<id>, all)
export type MentionTag = { tag: string; id: string };
type Quoted = { seq?: number; by?: string; source: { id: string; name: string } };
// 引用链 (#861): 按 seq 取已加载的消息, 与外接 Agent 的显示名
export type QuoteChain = { get: (seq: number) => ChainMsg | undefined; name: (id: string) => string | undefined };
type AgentRef = { keyId: string; sourceId?: string };

export const tagOf = (name: string): string => `@${name}`;
// "@小明" 不能算进 "@小明的助手": 后面得是空白或结尾
const hasTag = (text: string, tag: string): boolean => {
  for (let i = text.indexOf(tag); i >= 0; i = text.indexOf(tag, i + 1)) {
    const after = text[i + tag.length];
    if (after === undefined || /\s/.test(after)) return true;
  }
  return false;
};

/**
 * 引用即 @ (docs/api/chat.md "提醒", ctx.md 第 5 节, 与安卓 quoteMention 同规则):
 * 自己的不带; 真人带账号 id; 外接机器人带 ctx:<id> (人引用它算触发); 定时巡群的云 Agent带 agent:<keyId>; 其余来源不带。
 * 引用即补充 (#861): 引用链 (协议 chainAgent, 最多 20 层) 里有外接 Agent 发的或 @ 它的, 带那个 Agent, 自己的与别人的补充都算。
 */
export function quoteMention(m: Quoted, me: string | undefined, agents: readonly AgentRef[] = [], chain?: QuoteChain): MentionTag | null {
  const sid = m.source.id;
  const via = chain && m.seq !== undefined ? chainAgent(m.seq, chain.get) : null;
  const viaName = via ? (via === sid ? m.source.name : chain?.name(via)) : undefined;
  if (via && viaName) return { tag: tagOf(viaName), id: via };
  if (me && m.by === me) return null;
  const tag = tagOf(m.source.name);
  if (sid.startsWith(USER_SOURCE_PREFIX)) {
    const uid = sid.slice(USER_SOURCE_PREFIX.length);
    return uid && uid !== me ? { tag, id: uid } : null;
  }
  if (sid.startsWith(CTX_MENTION_PREFIX)) return { tag, id: sid };
  const a = agents.find((x) => x.sourceId === sid);
  return a ? { tag, id: MENTION_AGENT_PREFIX + a.keyId } : null;
}

/** 换引用时换掉开头那个自动带上的 "@名字 " (用户改过就不动), 再把新的放到最前面; 文字里已有就不重复。 */
export function swapQuoteTag(text: string, prev: string | null, next: string | null): string {
  const rest = prev && text.startsWith(`${prev} `) ? text.slice(prev.length + 1) : text;
  if (!next || hasTag(rest, next)) return rest;
  return `${next} ${rest.replace(/^\s+/, "")}`;
}

// 切点 ui.chat.composer.mention 的 core (#689): 改文字与放光标是一步, 光标落在插入段 "@名字 " 的末尾
export type Edit = { text: string; caret: number };

/** 在 pos 处插入 "@名字 "; 前面紧挨着字时先补一个空格。 */
export function insertMention(text: string, pos: number, name: string): Edit {
  const at = Math.max(0, Math.min(pos, text.length));
  const pre = text.slice(0, at);
  const ins = `${pre && !/\s$/.test(pre) ? " " : ""}${tagOf(name)} `;
  return { text: pre + ins + text.slice(at), caret: at + ins.length };
}

/** 选中候选: 光标前最近的 "@词" 换成 "@名字 "; 光标前没有 @ 时当作在光标处插入。 */
export function pickMention(text: string, caret: number, name: string): Edit {
  const end = Math.max(0, Math.min(caret, text.length));
  const head = text.slice(0, end);
  const start = Math.max(head.lastIndexOf("@"), head.lastIndexOf("＠"));
  if (start < 0) return insertMention(text, end, name);
  const tag = `${tagOf(name)} `;
  const rest = text.slice(end).replace(/^ /, "");
  return { text: text.slice(0, start) + tag + rest, caret: start + tag.length };
}

/** 发出去的 mentions: 只带文字里还留着的 @, 删掉的就不带; 去重。 */
export function sentMentions(text: string, picked: ReadonlyMap<string, string>): string[] {
  return [...new Set([...picked].filter(([tag]) => hasTag(text, tag)).map(([, id]) => id))];
}

// 输入框里的 @ 实体 (#661, 对标微信 / QQ): 选中候选后 "@名字" 整段是一个实体, 光标进不去, 退格整段删; 名字里可以有空格
export type TagRange = { start: number; end: number; tag: string };

/** 文字里每个 @ 实体的位置 (后面是空白或结尾才算); 长的先占, "@Hark 2" 不会被 "@Hark" 抢走。 */
export function tagRanges(text: string, tags: Iterable<string>): TagRange[] {
  const out: TagRange[] = [];
  for (const tag of [...new Set(tags)].sort((a, b) => b.length - a.length)) {
    for (let i = text.indexOf(tag); i >= 0; i = text.indexOf(tag, i + 1)) {
      const end = i + tag.length;
      const after = text[end];
      if ((after === undefined || /\s/.test(after)) && !out.some((r) => i < r.end && end > r.start)) out.push({ start: i, end, tag });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** 退格: 光标紧跟在实体后 (或实体后的那个空格后) 时整段删掉, 返回新文字与光标; 不是就 null, 交给输入框。 */
export function backspaceTag(text: string, caret: number, tags: Iterable<string>): { text: string; caret: number } | null {
  const r = tagRanges(text, tags).find((x) => caret > x.start && (caret <= x.end || (caret === x.end + 1 && text[x.end] === " ")));
  if (!r) return null;
  const end = caret === r.end + 1 ? caret : r.end;
  return { text: text.slice(0, r.start) + text.slice(end), caret: r.start };
}

/** 左右键把实体当整体 (#1065): 从 caret 往 dir 走一步会碰到实体时返回实体另一头, 不碰时 null 交给输入框。 */
export function skipTag(text: string, caret: number, tags: Iterable<string>, dir: -1 | 1): number | null {
  const r = tagRanges(text, tags).find((x) => (dir < 0 ? caret > x.start && caret <= x.end : caret >= x.start && caret < x.end));
  if (!r) return null;
  return dir < 0 ? r.start : r.end;
}

/** 光标落进实体中间时挪到实体末尾。 */
export function snapCaret(text: string, caret: number, tags: Iterable<string>): number {
  const r = tagRanges(text, tags).find((x) => caret > x.start && caret < x.end);
  return r ? r.end : caret;
}

/** 手打的 @名字 也认 (含空格的名字): 候选名按长的先比, 返回文字里出现的 "@名字" 到 id。 */
export function typedTags(text: string, candidates: readonly { id: string; name: string }[]): Map<string, string> {
  const byTag = new Map(candidates.map((c) => [tagOf(c.name), c.id] as const));
  return new Map(tagRanges(text, byTag.keys()).map((r) => [r.tag, byTag.get(r.tag)!] as const));
}

/** 光标前正在打的 @词: 普通的到空白为止; 有候选名以它开头时可以带空格 (手打 "@Hark 2")。 */
export function typedQuery(before: string, names: readonly string[]): string | null {
  // @ 前面不是英文字母数字与邮箱符号就算在 @ 人 (#801): "你好@", "@小明 和@" 都弹, "a@b.com" 不弹; 全角 ＠ 同 @
  const plain = /(?:^|[^A-Za-z0-9._%+-])[@＠]([^\s@＠]*)$/.exec(before)?.[1];
  if (plain !== undefined) return plain;
  const m = /(?:^|[^A-Za-z0-9._%+-])[@＠]([^\n@＠]{1,40})$/.exec(before);
  if (!m) return null;
  const q = m[1]!.toLowerCase();
  return names.some((n) => n.toLowerCase().startsWith(q) && n.length > q.length) ? m[1]! : null;
}
