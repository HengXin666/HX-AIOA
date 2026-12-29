import { ctxWorkLabel, ctxWorkOf, turnAgo, type CtxChatBot, type PresenceEntry } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ChevronDown, MessageSquare, RefreshCw, TriangleAlert, UserRoundCog, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { composeBus } from "../../../core/compose-bus";
import { ChatAgentRail, type ChatAgentRailItem } from "../../chat-view/ChatScroll";
import { CHAT_COLUMN } from "../../chat-view/model";
import { AgentFace } from "../AgentFace";
import { AgentChat } from "../MentionDelivery";
import { splitReason } from "./refs";

// #25810 提案 HX-UI KitAgentStatusBar (安卓同名): 输入框上方一排, 取代 "工作中胶囊 + 一行截断的出错串"
// 左: 工作中胶囊 (就是线上 ChatAgentRail, 尺寸 / 弹层 / 定位跳转都不变)
// 右: 出错胶囊 (危险色, "2 个出错 · 小比, 小寻"), 点开出错面板: 每个 Agent 一张, 先写一句重点 (怎么了), 再写原因 (整句换行不截断), 最后是能点的下一步
// 下一步: 换一位 (输入框放 "@" 弹候选, 人选接手的) / 请接入它的人看网关 (输入框 @接入人) / 和它对话 (开和它的窗口) / 知道了 (本机收起这一次, 再出错再出现)
let openNow = false;
const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());
export const errorsPanel = {
  open: () => ((openNow = true), ping()),
  toggle: () => ((openNow = !openNow), ping()),
};
const useErrorsOpen = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => openNow);

export type AgentFail = { id: string; name: string; state: "failed" | "timeout"; label: string; head: string; cause: string; next: string; at?: number; issuer?: { id: string; name: string } };

export function failsOf(typing: readonly PresenceEntry[], bots: readonly CtxChatBot[] | undefined, now = Date.now()): AgentFail[] {
  return typing.flatMap((t) => {
    if (!t.id.startsWith("ctx:")) return [];
    const w = ctxWorkOf(t, now);
    if (w.state !== "failed" && w.state !== "timeout") return [];
    const label = ctxWorkLabel(w);
    const r = splitReason(w.reason ?? label);
    const issuer = bots?.find((b) => b.id === t.id)?.issuer;
    return [{ id: t.id, name: t.name, state: w.state, label, ...r, ...(t.work?.at ? { at: t.work.at } : {}), ...(issuer ? { issuer: { id: issuer.id, name: issuer.name } } : {}) }];
  });
}

const failKey = (f: AgentFail) => `${f.id}:${f.at ?? ""}`;

export function AgentStatusBar({ channel, items, fails, bots, people, jump }: { channel: string; items: ChatAgentRailItem[]; fails: AgentFail[]; bots: readonly CtxChatBot[] | undefined; people: string; jump?: { label: string; go: () => void } }) {
  const open = useErrorsOpen();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [talk, setTalk] = useState<CtxChatBot | null>(null);
  const shown = fails.filter((f) => !hidden.has(failKey(f)));
  if (!items.length && !shown.length && !people) return null;
  const extra =
    shown.length > 0 || people ? (
      <>
        {shown.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={open}
            onClick={errorsPanel.toggle}
            className="h-10 max-w-full gap-2 rounded-full border-sem-danger/40 bg-sem-danger/10 pr-3 pl-3 text-sem-danger hover:bg-sem-danger/15 hover:text-sem-danger"
            data-agent-fail-pill=""
          >
            <TriangleAlert className="size-4" />
            <span className="text-xs font-medium tabular-nums">{shown.length} 个出错</span>
            <span className="min-w-0 truncate text-xs text-foreground/80">{shown.map((f) => f.name).join(", ")}</span>
            <ChevronDown className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
          </Button>
        )}
        {people && <span className="text-xs text-muted-foreground">{people}</span>}
      </>
    ) : undefined;
  return (
    <>
      {open && shown.length > 0 && (
        <div className={`px-3 pb-1.5 ${CHAT_COLUMN}`} data-point="ui.chat.agent.status">
          <div className="flex flex-col gap-2 rounded-xl border border-sem-border bg-sem-card p-2 shadow-sm" data-agent-fails="">
            <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
              <TriangleAlert className="size-3.5 text-sem-danger" />
              <span className="font-medium text-foreground">{shown.length} 个 Agent 出错</span>
              <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="收起" onClick={errorsPanel.toggle}>
                <X />
              </Button>
            </div>
            {shown.map((f) => {
              const bot = bots?.find((b) => b.id === f.id);
              return (
                <div key={failKey(f)} className="flex min-w-0 gap-2.5 rounded-lg px-2 py-2 hover:bg-sem-muted/40" data-agent-fail={f.id}>
                  <span className="mt-0.5 shrink-0">
                    <AgentFace channel={channel} sourceId={f.id} name={f.name} size="sm" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="font-medium text-foreground">{f.name}</span>
                      <span className="text-xs font-medium text-sem-danger">{f.label}</span>
                      {f.at && <span className="text-xs text-muted-foreground">{turnAgo(f.at, Date.now()) || "刚刚"}</span>}
                    </div>
                    <p className="text-sm font-medium break-words text-foreground">{f.head}</p>
                    {(f.cause || f.next) && <p className="text-xs break-words text-muted-foreground">{[f.cause, f.next].filter(Boolean).join("，")}</p>}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button size="xs" variant="outline" onClick={() => composeBus.emit({ channel, pick: true })} data-fail-act="swap">
                        <RefreshCw />
                        换一位
                      </Button>
                      {f.issuer && (
                        <Button size="xs" variant="outline" onClick={() => f.issuer && composeBus.emit({ channel, id: f.issuer.id, name: f.issuer.name })} data-fail-act="issuer">
                          <UserRoundCog />
                          请{f.issuer.name}看网关
                        </Button>
                      )}
                      {bot && (
                        <Button size="xs" variant="ghost" onClick={() => setTalk(bot)} data-fail-act="talk">
                          <MessageSquare />
                          和它对话
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setHidden((s) => new Set(s).add(failKey(f)))} data-fail-act="ok">
                        知道了
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <ChatAgentRail items={items} {...(jump ? { jump } : {})} {...(extra ? { extra } : {})} />
      {talk && <AgentChat channel={channel} bot={talk} name={talk.name} onClose={() => setTalk(null)} />}
    </>
  );
}
