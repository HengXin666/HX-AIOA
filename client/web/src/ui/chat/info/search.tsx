import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { useChats } from "../../../app/hooks";
import { nav } from "../../../app/router";
import { chats } from "../../../core/chats";
import { SEARCH_MIN, searchMessages } from "../../../core/msg-search";
import { shortTime } from "../../ChatList";
import { KitBlock, KitQuiet, KitRow, KitRowGroup } from "../../kit";

/** 子页 search: 查找本群聊天记录 (对照安卓 GroupSearch); 只在已加载的消息里找, 更早的按需往前取; 点结果跳到那一条。 */
export function SearchPage({ channel }: { channel: string }) {
  useChats();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const t = chats.thread(channel);
  useEffect(() => {
    if (!chats.thread(channel)?.synced) void chats.loadThread(channel).catch(() => undefined);
  }, [channel]);
  const items = t?.items;
  const hits = useMemo(() => searchMessages([{ channel, items: items ?? [] }], q), [channel, items, q]);
  const older = () => {
    setBusy(true);
    void chats
      .loadThread(channel)
      .catch((e: Error) => kitToast.error(e.message))
      .finally(() => setBusy(false));
  };
  const short = [...q.trim()].length < SEARCH_MIN;
  return (
    <KitBlock title="查找记录" icon={<Search />} count={short ? undefined : hits.length} hint="在已加载的消息里找正文与文件名">
      <Input autoFocus leading={<Search />} placeholder="输入关键词" value={q} onChange={(e) => setQ(e.target.value)} />
      {short ? (
        <KitQuiet icon={<Search />}>至少输入 {SEARCH_MIN} 个字</KitQuiet>
      ) : hits.length ? (
        <KitRowGroup>
          {hits.map((h) => (
            <KitRow key={h.seq} size="sm" title={h.snippet} sub={`${h.from} · ${shortTime(h.ts)}`} lines={1} onOpen={() => nav("chat", channel, String(h.seq))} />
          ))}
        </KitRowGroup>
      ) : (
        <KitQuiet icon={<Search />}>已加载的消息里没有找到</KitQuiet>
      )}
      {t?.more && !short && (
        <Button size="sm" variant="ghost" className="w-full" disabled={busy} onClick={older}>
          {busy ? "正在取更早的消息" : "从更早的消息里找"}
        </Button>
      )}
    </KitBlock>
  );
}
