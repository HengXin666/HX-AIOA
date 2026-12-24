import type { HostPageIn, SpaceWithState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Puzzle } from "lucide-react";
import { createContext, useContext, useState, type ComponentType } from "react";
import { useMounts, type MountItem } from "../../core/slots";
import { spaceActionsOf } from "../../core/space-mounts";
import { DispatchFailsDialog, useDispatchFails } from "../cloudagent/DispatchFails";
import { DispatchStatsDialog } from "../cloudagent/DispatchStats";
import { ReceiptStatsDialog } from "../cloudagent/ReceiptStats";
import { KitOverlay } from "../kit";
import { PluginView } from "../pview/PluginView";
import { HOST_PAGE_ICONS } from "../shell/host-icons";
import { NavIcon } from "../shell/NavIcon";

type Dialog = ComponentType<{ open: boolean; onClose: () => void }>;

// 页面里已经取过的派活没接成记录 (云 Agent 页账号行的拒接标记用同一份), 有就不再取一次
export const DispatchFailsShared = createContext<ReturnType<typeof useDispatchFails> | null>(null);

function OwnFails({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <DispatchFailsDialog open={open} onClose={onClose} s={useDispatchFails()} />;
}

function FailsAction({ open, onClose }: { open: boolean; onClose: () => void }) {
  const shared = useContext(DispatchFailsShared);
  return shared ? <DispatchFailsDialog open={open} onClose={onClose} s={shared} /> : <OwnFails open={open} onClose={onClose} />;
}

// 页头动作挂的宿主原生弹窗 (#1359): 弹窗自带外框 (标题, 说明, 刷新), 漏登记 tsc 报错
const SPACE_ACTION_VIEWS = {
  "dispatch.stats": DispatchStatsDialog,
  "dispatch.fails": FailsAction,
  "receipt.stats": ReceiptStatsDialog,
} satisfies Record<HostPageIn<"space.action">, Dialog>;

function ViewDialog({ m, open, onClose }: { m: MountItem; open: boolean; onClose: () => void }) {
  return (
    <KitOverlay open={open} onClose={onClose} title={m.title} description={m.summary} size="lg">
      {open && <PluginView plugin={m.plugin} view={m.view!} bare opts={{ slot: "space.action" }} />}
    </KitOverlay>
  );
}

function Action({ m }: { m: MountItem }) {
  const [open, setOpen] = useState(false);
  const Host = m.host ? SPACE_ACTION_VIEWS[m.host as HostPageIn<"space.action">] : undefined;
  const fallback = m.host ? HOST_PAGE_ICONS[m.host] : Puzzle;
  const close = () => setOpen(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <NavIcon icon={m.icon} fallback={fallback} className="" />
        {m.title}
      </Button>
      {Host ? <Host open={open} onClose={close} /> : <ViewDialog m={m} open={open} onClose={close} />}
    </>
  );
}

/** 插件空间页头动作 (插槽 space.action, 切点 ui.space.action): 宿主画按钮与弹窗外框, 挂载里有才出现。 */
export function SpaceActions({ space }: { space: SpaceWithState }) {
  const actions = spaceActionsOf(space.id, useMounts("space.action"));
  return actions.map((m) => <Action key={m.id} m={m} />);
}
