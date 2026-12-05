import { MENTION_AGENT_PREFIX, MENTION_ALL, MEMBERS_DEFAULT_LIMIT, PATH_CHAT_MEMBERS, QUERY_LIMIT, type ChatMeta, type RoomMembers } from "@hx-aioa/protocol";
import { Bot, Plug, Users } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { api, currentUser, fill } from "../../core/auth";
import { useChatBots } from "../../core/ctx";
import { useProjects } from "../../core/projects";
import { PATH_WORKSPACE_MEMBERS } from "../../core/projects-const";
import { UserAvatar } from "../UserAvatar";
import { CTX_TAG } from "./bot-presence";
import { flatten, type Candidate, type CandidateGroup, type CandidateInput, type WorkspaceMembers } from "./mention-groups";

export type { Candidate } from "./mention-groups";
// 输入框里光标前的 "@词": 只在行首或空白后才算
const AT_RE = /(?:^|\s)@([^\s@]*)$/;
const KIND_NOTE: Record<Candidate["kind"], string> = { all: "所有人", agent: "Agent", bot: "", user: "" };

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

// @ 候选 (对照安卓 ch-mention, #131 #351): 全体, 群 Agent, 可 @ 的外接机器人 (服务端 canMention), 真人按工作区; 成员只在第一次弹出时取一页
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
  const agents: Candidate[] = (meta?.agents ?? []).map((a) => ({ id: MENTION_AGENT_PREFIX + a.keyId, name: a.name, kind: "agent" }));
  const all: Candidate[] = room || agents.length ? [{ id: MENTION_ALL, name: "全体", kind: "all" }] : [];
  const mentionable: Candidate[] = (bots ?? []).filter((b) => b.canMention).map((b) => ({ id: b.id, name: b.name, kind: "bot", note: `${CTX_TAG} · ${b.issuer.name} 颁发` }));
  return { head: [...all, ...agents], bots: mentionable, users: users ?? [], workspaces };
}

const icon = (c: Candidate) => (c.kind === "user" ? <UserAvatar id={c.avatar} name={c.name} size="sm" /> : c.kind === "agent" ? <Bot /> : c.kind === "bot" ? <Plug /> : <Users />);

export function MentionList({ groups, index, onPick }: { groups: CandidateGroup[]; index: number; onPick: (c: Candidate) => void }) {
  const flat = flatten(groups);
  if (!flat.length) return null;
  const at = flat[index]?.key;
  return (
    <ul role="listbox" aria-label="@ 选择" className="absolute bottom-full left-0 z-20 mb-2 max-h-80 w-72 max-w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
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
