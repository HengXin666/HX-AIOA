import { CTX_SOURCE_TYPE, turnAgo, type Topic, type TopicStatus } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { useSyncExternalStore } from "react";
import { link, nav } from "../../../app/router";
import { Emitter } from "../../../core/emitter";
import type { Message } from "../../../core/chats";
import { participants, TOPIC_TONE, topicStatusText, type Who } from "../../../core/topic-model";
import { topics } from "../../../core/topics";
import { shortTime } from "../../ChatList";
import { KIT_BADGE, TopicIcon } from "../../kit";
import { PersonAvatar } from "../../people/PersonAvatar";
import { AgentFace } from "../AgentFace";

// 议题 (#832) 各处共用的小件: 状态胶囊, 参与者头像排, 时间, 进入议题
export const TOPIC_ICON = TopicIcon;
export const TOPIC_POINT = {
  stream: "ui.chat.topic.stream",
  card: "ui.chat.topic.card",
  menu: "ui.chat.topic.menu",
  rail: "ui.chat.topic.rail",
  open: "ui.chat.topic.open",
  anchor: "ui.chat.topic.anchor",
  view: "ui.chat.topic.view",
  repo: "ui.chat.group.repo",
} as const;

export const openTopic = (room: string, id: number) => nav("chat", room, "topic", String(id));
/** 议题页的链接, 入口给 href 才能中键开新标签页 (#856)。 */
export const topicHref = (room: string, id: number): string => link("chat", room, "topic", String(id));
export const topicWhen = (at: number, now = Date.now()) => turnAgo(at, now) || shortTime(at);

export function TopicPill({ status, live }: { status: TopicStatus; live?: boolean }) {
  return (
    <Badge variant="outline" dot={KIT_BADGE[TOPIC_TONE[status]]} live={live} className="shrink-0">
      {topicStatusText(status)}
    </Badge>
  );
}

const SYSTEM_PREFIX = "system:";
// 服务端读时现算的参与者 (#830 后续, 并行加进 Topic): 有就用它, 没有退回按消息推
type ServerPeople = { people?: { id: string; name: string; agent?: boolean }[]; peopleMore?: number };
const serverWho = (p: { id: string; name: string; agent?: boolean }): Who => {
  if (p.agent || p.id.startsWith("ctx:") || p.id.startsWith("agent:")) return { id: p.id, name: p.name };
  const uid = p.id.startsWith("user:") ? p.id.slice(5) : p.id;
  return { id: `user:${uid}`, name: p.name, uid };
};
/** 参与者总数 (含服务端没列全的 peopleMore)。 */
export const topicPeopleCount = (t: Topic, people: readonly Who[]): number => people.length + ((t as Topic & ServerPeople).peopleMore ?? 0);

/** 参与者: 服务端给了 people 就用它; 否则开议题的人 + 收进来的与议题里的消息的发送者。 */
export function topicPeople(t: Topic, extra: readonly Message[]): Who[] {
  const given = (t as Topic & ServerPeople).people;
  if (given?.length) return given.map(serverWho);
  const msgs = [...extra, ...(topics.detail(t.id)?.messages ?? [])];
  const first = msgs.find((m) => m.by === t.by || m.source.id === t.by);
  return participants(t, msgs, () => first?.source.name ?? "");
}

/** 重叠的参与者头像 (人经 PersonAvatar, Agent 经 AgentFace), 多出的写 +N。 */
export function WhoStack({ room, people, max = 4 }: { room: string; people: readonly Who[]; max?: number }) {
  if (!people.length) return null;
  return (
    <span className="flex shrink-0 items-center -space-x-1.5" title={people.map((p) => p.name).join(", ")}>
      {people.slice(0, max).map((p) => (
        <span key={p.id} className="rounded-full ring-2 ring-sem-background">
          {p.uid ? <PersonAvatar uid={p.uid} name={p.name} size="xs" /> : <AgentFace channel={room} sourceId={p.id} name={p.name} size="xs" />}
        </span>
      ))}
      {people.length > max && <span className="pl-2.5 text-xs text-muted-foreground">+{people.length - max}</span>}
    </span>
  );
}

/** 议题里有 Agent 在工作中: 在线状态里正在干活且在参与者里的 Agent 名字。 */
export function workingIn(people: readonly Who[], typing: readonly { id: string; name: string }[]): string[] {
  return typing.filter((x) => (x.id.startsWith(`${CTX_SOURCE_TYPE}:`) || x.id.startsWith("agent:")) && people.some((p) => p.id === x.id)).map((x) => x.name);
}

// 右栏页签 (#832): 议题 / 成员 / 公告 / 文件; 页头 议题 N 打开右栏并切到 议题
export type RailTab = "topics" | "members" | "notice" | "files";
const railTabChanged = new Emitter<void>();
let railTabNow: RailTab = "members";
export function setRailTab(t: RailTab): void {
  railTabNow = t;
  railTabChanged.emit();
}
export const useRailTab = (): RailTab => useSyncExternalStore((fn) => railTabChanged.on(fn), () => railTabNow);

/** 群流议题卡由系统 "议题" 发 (#864): 头部名字与头像换成开议题的人 (按 t.by 在服务端快照的参与者里找, 不靠顺序); 卡不是系统发的或找不到时照旧。 */
export function topicOpenerMsg(m: Message, t: Topic | undefined): Message | null {
  if (!t || !m.source.id.startsWith(SYSTEM_PREFIX)) return null;
  const p = (t as Topic & ServerPeople).people?.find((x) => x.id === t.by || x.id === `user:${t.by}`);
  if (!p) return null;
  const w = serverWho(p);
  return { ...m, source: { ...m.source, id: w.id, name: w.name, type: w.uid ? "user" : CTX_SOURCE_TYPE }, ...(w.uid ? { by: w.uid } : {}) };
}

// 议题内页顶部的议题卡展开还是收起 (#868): 记在本机, 默认收起成一行
const PIN_KEY = "aioa.topic.pin.open";
const pinChanged = new Emitter<void>();
export function setTopicPinOpen(open: boolean): void {
  localStorage.setItem(PIN_KEY, open ? "1" : "0");
  pinChanged.emit();
}
export const useTopicPinOpen = (): boolean => useSyncExternalStore((fn) => pinChanged.on(fn), () => localStorage.getItem(PIN_KEY) === "1");
