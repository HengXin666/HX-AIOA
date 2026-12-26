import { AGENT_FAMILY_CLOUD, AGENT_KINDS, kindTitle, ctxBotMentionable, ctxBotTag, pollAtNote, pollRelays, MENTION_AGENT_PREFIX, MENTION_AGENT_SOURCE_PREFIX, MENTION_ALL, POINT_MENTION_CANDIDATES, type ChatMeta, type RoomRole } from "@hx-aioa/protocol";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { currentUser } from "../../core/auth";
import { useRoster } from "../../core/roster";
import { chats } from "../../core/chats";
import { useChatBots, useChatPolls } from "../../core/ctx";
import { KitAvatar } from "../kit";
import { PersonAvatar } from "../people/PersonAvatar";
import { AgentFaceView } from "./AgentFace";
import { flatten, type Candidate, type CandidateGroup, type CandidateInput } from "./mention-groups";

export type { Candidate } from "./mention-groups";
// 输入框里光标前的 "@词": 只在行首或空白后才算
const AT_RE = /(?:^|\s)@([^\s@]*)$/;
/** 次行与备注按 " · " 分段换行, 段内不拆 (同安卓 keepWords)。 */
export const keepWords = (s: string): string => s.split(" · ").map((seg) => seg.replace(/ /g, "\u00a0")).join(" · ");
// 定时巡群自己在群里发言 (#672); 模式标写它怎么收 @ (#752, 协议 pollAtNote): 接了网关账号的即时收 (马上转进它的任务对话), 否则定时收 (下一轮巡群)
export const pollNote = (relays: boolean) => `${kindTitle("cloud-poll")} · ${pollAtNote(relays)} · 群主接入`;
// 段名, 全体与身份标同安卓 MentionOps (#661): "全体成员 · N 人", 成员写 群主 / 管理员 / 成员
export const ALL_LABEL = "全体成员";
const ROLE_NOTE: Record<RoomRole, string> = { owner: "群主", admin: "管理员", member: "成员" };

export const queryAt = (before: string): string | null => AT_RE.exec(before)?.[1] ?? null;

// 切点 ui.chat.mention.candidates 的 core: 候选来源 (对照安卓 ch-mention, #131 #351 #661), 分段与去重在 mention-groups.ts: 只列本群: 全体, 本群收 @ 的 Agent (与右栏同一批, 备注写种类与谁接入), 本群成员; 成员是本地完整名单
export function useCandidates(channel: string, meta: ChatMeta | undefined, active: boolean, topic?: number): CandidateInput {
  const room = Boolean(meta?.members);
  const bots = useChatBots(channel);
  const polls = useChatPolls(channel);
  // 完整名单在本地 (#1295, core/roster.ts), 随 WebSocket 增删改; 过滤与滚动都在本地算
  const members = useRoster(channel, active && room);
  const me = currentUser()?.id;
  const users: Candidate[] = (members ?? []).filter((m) => m.id !== me).map((m) => ({ id: m.id, name: m.display || m.name, kind: "user", avatar: m.avatar, note: ROLE_NOTE[m.role] }));
  // 群主有 meta.agents (带 keyId); 成员只有只读名单 polls (#601, 不给 keyId), 用 sourceId 记号, 服务端发送时换成 keyId (#1382)
  const owned = meta?.agents;
  const agents: Candidate[] = owned
    ? owned.map((a) => ({ id: MENTION_AGENT_PREFIX + a.keyId, name: a.name, kind: "agent", face: polls?.find((p) => p.sourceId === a.sourceId)?.face, note: pollNote(pollRelays(a)) }))
    : (polls ?? []).map((p) => ({ id: MENTION_AGENT_SOURCE_PREFIX + p.sourceId, name: p.name, kind: "agent", face: p.face, note: pollNote(!!p.taskTitle) }));
  const all: Candidate[] = room || agents.length ? [{ id: MENTION_ALL, name: ALL_LABEL, kind: "all", avatar: meta?.avatar, ...(meta?.members ? { note: `${meta.members} 人` } : {}) }] : [];
  // 只列收 @ 的 (#661, 协议 ctxBotMentionable): 只读的在右栏标只读, 不进候选; 备注写种类, 模式 (桥接 / 读写, #672) 与谁接入
  // 议题范围的 (#844) 只进它那个议题的候选
  const mentionable = (bots ?? []).filter((b) => ctxBotMentionable(b, topic)).map((b) => {
    const k = AGENT_KINDS[b.kind];
    return { id: b.id, name: b.name, face: b.face, cloud: AGENT_FAMILY_CLOUD[k.family], note: `${k.label} · ${ctxBotTag(b)} · ${b.issuer.name} 接入` };
  });
  const cloud: Candidate[] = mentionable.filter((b) => b.cloud).map(({ cloud: _c, ...b }) => ({ ...b, kind: "agent" }));
  const local: Candidate[] = mentionable.filter((b) => !b.cloud).map(({ cloud: _c, ...b }) => ({ ...b, kind: "bot" }));
  return { head: [...all, ...agents, ...cloud], bots: local, users };
}

/** 这条消息 @ 到的名字 (#661): 外接 Agent 按本群在读的显示名, 定时巡群按群资料; 用来整段高亮含空格的名字。 */
export function useMentionNames(channel: string, mentions: readonly string[] | undefined): string[] | undefined {
  const bots = useChatBots(channel);
  const polls = useChatPolls(channel);
  // @ 到人 (#1781 Agent 正文认出的也算) 按本地成员名单取显示名, 名字含空格或带 "#2" 序号时也只亮名字那段 (同安卓按成员名比)
  const people = useRoster(channel, !!mentions?.some((id) => id !== MENTION_ALL && !id.includes(":")));
  if (!mentions?.length || !channel) return undefined;
  const agents = chats.meta(channel)?.agents;
  // 成员没有 keyId 对不上 "agent:<keyId>" 时, 退回本群定时巡群的名字; 高亮只认正文里真有的 "@名字"
  const agentName = (id: string): string[] => {
    if (!id.startsWith(MENTION_AGENT_PREFIX)) return [];
    if (agents) return [agents.find((a) => MENTION_AGENT_PREFIX + a.keyId === id)?.name ?? ""];
    return (polls ?? []).map((p) => p.name);
  };
  const person = (id: string): string[] => { const m = people?.find((x) => x.id === id); return m ? [m.display || m.name] : []; };
  const names = [...new Set(mentions.flatMap((id) => { const b = bots?.find((x) => x.id === id)?.name; return b ? [b] : [...agentName(id), ...person(id)]; }))].filter((n): n is string => !!n);
  return names.length ? names : undefined;
}

// 人 = 其头像, Agent = 服务端解析的 face (#711, 与消息, 右栏, 群资料同一个), 全体 = 群头像或群图形 (与安卓 MentionList 同)
const icon = (c: Candidate) =>
  c.kind === "user" ? <PersonAvatar uid={c.id} avatar={c.avatar} name={c.name} size="sm" /> : c.kind === "all" ? <KitAvatar face={{ kind: "place", place: "group", photo: c.avatar }} name={c.name} size="sm" /> : <AgentFaceView face={c.face} name={c.name} size="sm" seed={c.id} />;

// 卡比内容矮时底部提示还能往下滚, 免得以为候选只有看得到的这些
const MORE_HINT = "向下滚动看更多";
const useMoreBelow = (deps: unknown) => {
  const ref = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  const check = () => {
    const el = ref.current;
    setMore(!!el && el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  };
  useLayoutEffect(check, [deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, more, check };
};

export function MentionList({ groups, index, onPick }: { groups: CandidateGroup[]; index: number; onPick: (c: Candidate) => void }) {
  const flat = flatten(groups);
  const { ref, more, check } = useMoreBelow(flat.length);
  if (!flat.length) return null;
  const at = flat[index]?.key;
  return (
    <ul ref={ref} onScroll={check} role="listbox" aria-label="@ 选择" data-point={POINT_MENTION_CANDIDATES} className="absolute bottom-full left-0 z-20 mb-2 max-h-96 w-72 max-w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
      {groups.map((g) => (
        <Fragment key={g.key}>
          {g.label && (
            <li role="presentation" className="px-2 pb-0.5 pt-2 text-xs text-muted-foreground">
              {g.label}
            </li>
          )}
          {g.items.map((c) => {
            const key = `${g.key}/${c.id}`;
            return (
              <li key={key} role="option" aria-selected={key === at}>
                <button
                  type="button"
                  // 不抢输入框焦点
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPick(c)}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm [&_svg]:size-4 ${key === at ? "bg-accent" : "hover:bg-muted"}`}
                >
                  {icon(c)}
                  {/* 备注放名字下面, 按段整段换行不截 (#754): 卡只有 w-72, 放名字右边会把 "即时收 @" 这类关键段截掉 */}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-foreground">{c.name}</span>
                    {c.note && <span className="text-xs text-muted-foreground">{keepWords(c.note)}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </Fragment>
      ))}
      {more && (
        <li role="presentation" className="sticky bottom-0 -mx-1 -mb-1 border-t border-border bg-popover py-1 text-center text-xs text-muted-foreground" data-mention-more="">
          {MORE_HINT}
        </li>
      )}
    </ul>
  );
}
