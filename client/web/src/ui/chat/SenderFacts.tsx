import { PATH_USER_ROOMS, type UserRooms } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { api, fill } from "../../core/auth";
import { chats, titleOf, type Message } from "../../core/chats";
import { agentFacts, spoke, spokeFact, type Fact } from "./sender-facts";
import { ago } from "./agent-status";

const SHOW_ROOMS = 3;
const nameOf = (channel: string) => {
  const c = chats.meta(channel);
  return c ? titleOf(c) : channel;
};

// 共同群 (#139 同一接口): 资料卡打开时请求一次; 取不到就不显示这一行
function useCommonRooms(uid: string | undefined): string[] | null {
  const [rooms, setRooms] = useState<string[] | null>(null);
  useEffect(() => {
    if (!uid) return;
    let live = true;
    void api<UserRooms>(fill(PATH_USER_ROOMS, uid)).then(
      (r) => live && setRooms(r?.channels ?? []),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [uid]);
  return rooms;
}

/** 资料卡的事实行 (对照安卓 ChatProfile): 人看共同群与本群发言, Agent 看可读群, 活跃, 接入与下次触发; 推送来源只有来源 id。 */
export function SenderFacts({ m, channel, uid, agentIndex }: { m: Message; channel: string; uid?: string; agentIndex?: number }) {
  const rooms = useCommonRooms(uid);
  const t = chats.thread(channel);
  const agent = agentIndex === undefined ? undefined : chats.meta(channel)?.agents?.[agentIndex];
  const facts: Fact[] = [];
  if (agent) facts.push(...agentFacts(agent, channel, nameOf, ago, Date.now()));
  else facts.push(spokeFact(spoke(t?.items ?? [], m.source.id), Boolean(t?.more), ago));
  if (uid && rooms) facts.push({ label: "共同群", value: rooms.length ? `${rooms.length} 个 · ${rooms.slice(0, SHOW_ROOMS).map(nameOf).join(", ")}${rooms.length > SHOW_ROOMS ? " 等" : ""}` : "没有" });
  if (!agent && !uid) facts.push({ label: "来源", value: m.source.id });
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-4 py-3 text-xs">
      {facts.map((f) => (
        <div key={f.label} className="contents">
          <dt className="text-muted-foreground">{f.label}</dt>
          <dd className="truncate text-foreground" title={f.value}>
            {f.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
