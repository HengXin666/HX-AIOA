import { anchoredNodes, SLOT_CTX_PATH, slotChatPath, type PluginView, type SlotItem, type ViewNode } from "@hx-aioa/protocol";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePluginView } from "../../core/pview";
import { slotReady, useSlot } from "../../core/slots";
import { ActCtx, type Act } from "./ctx";
import { Nodes } from "./nodes";

// 插槽 chat.message (#1311): 每个群取一次, 插件按消息 seq 给锚点段, 宿主把它画在那条消息下面 (如那条消息生出来的待办);
// 界面写了 refresh.data 的随插件数据变化 (pdata_sync) 重取, 不轮询
const SLOT = "chat.message";
type Part = { key: string; act: Act; nodes: ViewNode[] };
type Got = { act: Act; view: PluginView };
const PartsCtx = createContext<Map<string, Part[]>>(new Map());

function Feed({ it, ctx, onView }: { it: SlotItem; ctx: Record<string, string>; onView: (id: string, got: Got | null) => void }) {
  const v = usePluginView(it.plugin, it.view!, { slot: SLOT, ctx, initial: it.view$ });
  useEffect(() => {
    onView(it.id, v.view ? { act: v.act, view: v.view } : null);
  }, [it.id, v.view, v.act, onView]);
  useEffect(() => () => onView(it.id, null), [it.id, onView]);
  return null;
}

function Live({ channel, children }: { channel: string; children: ReactNode }) {
  const ctx = useMemo(() => ({ [SLOT_CTX_PATH]: slotChatPath(channel) }), [channel]);
  const { items } = useSlot(SLOT, ctx);
  const [got, setGot] = useState<Record<string, Got>>({});
  const onView = useMemo(() => (id: string, g: Got | null) => setGot((s) => (g ? { ...s, [id]: g } : Object.fromEntries(Object.entries(s).filter(([k]) => k !== id)))), []);
  const parts = useMemo(() => {
    const out = new Map<string, Part[]>();
    for (const [id, g] of Object.entries(got)) for (const [at, nodes] of anchoredNodes(g.view)) out.set(at, [...(out.get(at) ?? []), { key: id, act: g.act, nodes }]);
    return out;
  }, [got]);
  return (
    <PartsCtx.Provider value={parts}>
      {items.filter((it) => !it.error && it.view).map((it) => <Feed key={`${channel}/${it.id}`} it={it} ctx={ctx} onView={onView} />)}
      {children}
    </PartsCtx.Provider>
  );
}

/** 群消息列表外面包一层: 这个端能画 chat.message 时取一次本群的挂载界面。 */
export function MessageSlots({ channel, children }: { channel: string; children: ReactNode }) {
  return slotReady(SLOT) ? <Live channel={channel}>{children}</Live> : <>{children}</>;
}

/** 一条消息下面挂的插件内容; 自己发的靠右。 */
export function MessageSlot({ seq, mine }: { seq: number; mine: boolean }) {
  const parts = useContext(PartsCtx).get(String(seq));
  if (!parts?.length) return null;
  return (
    <div className={`flex ${mine ? "justify-end pr-10" : "pl-10"}`} data-slot-anchor={seq}>
      <div className="flex w-full max-w-md flex-col gap-1 rounded-xl border border-border bg-card/60 p-1">
        {parts.map((p) => (
          <ActCtx.Provider key={p.key} value={p.act}>
            <Nodes nodes={p.nodes} />
          </ActCtx.Provider>
        ))}
      </div>
    </div>
  );
}
