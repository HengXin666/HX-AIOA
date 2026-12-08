import { CTX_MENTION_PREFIX, MENTION_AGENT_PREFIX, USER_SOURCE_PREFIX } from "@hx-aioa/protocol";

// 输入框里的一个 @: 文字 "@名字" 与发出去的目标 id (账号 id, agent:<keyId>, ctx:<id>, all)
export type MentionTag = { tag: string; id: string };
type Quoted = { by?: string; source: { id: string; name: string } };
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
 */
export function quoteMention(m: Quoted, me: string | undefined, agents: readonly AgentRef[] = []): MentionTag | null {
  const sid = m.source.id;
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

/** 发出去的 mentions: 只带文字里还留着的 @, 删掉的就不带; 去重。 */
export function sentMentions(text: string, picked: ReadonlyMap<string, string>): string[] {
  return [...new Set([...picked].filter(([tag]) => hasTag(text, tag)).map(([, id]) => id))];
}
