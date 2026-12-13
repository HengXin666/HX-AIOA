import { AGENT_KINDS, MENTION_AGENT_PREFIX, MENTION_ALL, MEMBERS_DEFAULT_LIMIT, PATH_CHAT_MEMBERS, QUERY_LIMIT, type ChatMeta, type RoomMembers } from "@hx-aioa/protocol";
import { Fragment, useEffect, useState } from "react";
import { api, currentUser, fill } from "../../core/auth";
import { chats } from "../../core/chats";
import { useChatBots } from "../../core/ctx";
import { faces } from "../../core/faces";
import { useProjects } from "../../core/projects";
import { PATH_WORKSPACE_MEMBERS } from "../../core/projects-const";
import { KitAvatar } from "../kit";
import { PersonAvatar } from "../people/PersonAvatar";
import { flatten, type Candidate, type CandidateGroup, type CandidateInput, type WorkspaceMembers } from "./mention-groups";

export type { Candidate } from "./mention-groups";
// 输入框里光标前的 "@词": 只在行首或空白后才算
const AT_RE = /(?:^|\s)@([^\s@]*)$/;
const KIND_NOTE: Record<Candidate["kind"], string> = { all: "所有人", agent: "群主接入", bot: "", user: "" };

export const queryAt = (before: string): string | null => AT_RE.exec(before)?.[1] ?? null;

type WsMembers = { members?: { member: string }[] };
// 工作区成员按工作区缓存 (本页会话内), 只为 @ 分组用
const wsCache = new Map<string, Promise<ReadonlySet<string>>>();
const wsMembers = (id: string) => {
  let p = wsCache.get(id);
  if (!p) {
    p = api<WsMembers>(fill(PATH_WORKSPACE_MEMBERS, id))
      .then((r) => new Set((r?.members ?? []).map((m) => m.member)))
      .catch(() => new Set<string>());
    wsCache.set(id, p);
  }
  return p;
};

function useWorkspaces(active: boolean): WorkspaceMembers[] | null {
  const { view } = useProjects();
  const [got, setGot] = useState<WorkspaceMembers[] | null>(null);
  const key = view.workspaces.map((w) => w.id).join();
  useEffect(() => {
    if (!active || !view.workspaces.length) return;
    let live = true;
    const list = [...view.workspaces].sort((a, b) => a.ord - b.ord);
    void Promise.all(list.map((w) => wsMembers(w.id).then((members) => ({ id: w.id, name: w.name, members })))).then((r) => live && setGot(r));
    return () => {
      live = false;
    };
  }, [active, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}

// @ 候选 (对照安卓 ch-mention, #131 #351): 全体, 云 Agent, 可 @ 的本地 Agent (服务端 canMention, 组头已写种类, 备注只写谁颁发), 真人按工作区; 成员只在第一次弹出时取一页
export function useCandidates(channel: string, meta: ChatMeta | undefined, active: boolean): CandidateInput {
  const [users, setUsers] = useState<Candidate[] | null>(null);
  const room = Boolean(meta?.members);
  const bots = useChatBots(channel);
  const workspaces = useWorkspaces(active && room);
  useEffect(() => {
    if (!active || users || !room) return;
    const me = currentUser()?.id;
    void api<RoomMembers>(`${fill(PATH_CHAT_MEMBERS, channel)}?${QUERY_LIMIT}=${MEMBERS_DEFAULT_LIMIT}`)
      .then((r) => setUsers((r?.members ?? []).filter((m) => m.id !== me).map((m) => ({ id: m.id, name: m.display || m.name, kind: "user", avatar: m.avatar }))))
      .catch(() => setUsers([]));
  }, [active, users, room, channel]);
  const agents: Candidate[] = (meta?.agents ?? []).map((a) => ({ id: MENTION_AGENT_PREFIX + a.keyId, name: a.name, kind: "agent", avatar: faces.sender(a.sourceId)?.avatar }));
  const all: Candidate[] = room || agents.length ? [{ id: MENTION_ALL, name: "全体", kind: "all", avatar: meta?.avatar }] : [];
  // 用户触发的云 Agent 也拿外接令牌, 归到云 Agent 组 (#534)
  // 已接入的云 Agent 只读也列 (#661), @ 了会如实显示没送达与原因; 本地 Agent 只列能 @ 的
  const mentionable = (bots ?? []).filter((b) => b.joined).map((b) => ({ id: b.id, name: b.name, cloud: AGENT_KINDS[b.kind].family === "cloud", note: b.canMention ? `${b.issuer.name} 接入` : `只读 · ${b.issuer.name} 接入`, can: b.canMention })).filter((b) => b.can || b.cloud);
  const cloud: Candidate[] = mentionable.filter((b) => b.cloud).map(({ cloud: _c, can: _m, ...b }) => ({ ...b, kind: "agent" }));
  const local: Candidate[] = mentionable.filter((b) => !b.cloud).map(({ cloud: _c, can: _m, ...b }) => ({ ...b, kind: "bot" }));
  return { head: [...all, ...agents, ...cloud], bots: local, users: users ?? [], workspaces };
}

/** 这条消息 @ 到的名字 (#661): 外接 Agent 按本群在读的显示名, 定时巡群按群资料; 用来整段高亮含空格的名字。 */
export function useMentionNames(channel: string, mentions: readonly string[] | undefined): string[] | undefined {
  const bots = useChatBots(channel);
  if (!mentions?.length || !channel) return undefined;
  const agents = chats.meta(channel)?.agents ?? [];
  const names = mentions.map((id) => bots?.find((b) => b.id === id)?.name ?? agents.find((a) => MENTION_AGENT_PREFIX + a.keyId === id)?.name).filter((n): n is string => !!n);
  return names.length ? names : undefined;
}

// 人 = 其头像, 云 Agent = 主人设的头像或品牌, 全体 = 群头像或群图形, 其余没图是中性人形 (与安卓 MentionList 同)
const icon = (c: Candidate) =>
  c.kind === "user" ? <PersonAvatar uid={c.id} avatar={c.avatar} name={c.name} size="sm" /> : <KitAvatar face={c.kind === "all" ? { kind: "place", place: "group", photo: c.avatar } : { kind: "agent", brand: true, photo: c.avatar }} name={c.name} size="sm" />;

export function MentionList({ groups, index, onPick }: { groups: CandidateGroup[]; index: number; onPick: (c: Candidate) => void }) {
  const flat = flatten(groups);
  if (!flat.length) return null;
  const at = flat[index]?.key;
  return (
    <ul role="listbox" aria-label="@ 选择" className="absolute bottom-full left-0 z-20 mb-2 max-h-96 w-72 max-w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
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
                  <span className="min-w-0 flex-1 truncate text-foreground">{c.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{c.note ?? KIND_NOTE[c.kind]}</span>
                </button>
              </li>
            );
          })}
        </Fragment>
      ))}
    </ul>
  );
}
