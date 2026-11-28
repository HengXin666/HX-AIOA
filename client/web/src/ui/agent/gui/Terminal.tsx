import { IconButton } from "@hx/ui/agent";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { SquareTerminal, X } from "lucide-react";
import { TXT_NEED_PTY } from "../../../agentgui/constants";

// 照 t3code ThreadTerminalDrawer: 会话底部的终端抽屉 (mod+j); 探针还没有 PTY 接口, 先占位并写明缺什么, 不假装能用
export function TerminalDrawer({ onClose }: { onClose: () => void }) {
  return (
    <section aria-label="终端" className="flex h-56 shrink-0 flex-col border-t">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-[13px]">
        <SquareTerminal className="size-3.5 text-muted-foreground" />
        <span className="flex-1 font-medium">终端</span>
        <IconButton label="收起终端" onClick={onClose} className="size-7 text-muted-foreground [&_svg]:size-3.5">
          <X />
        </IconButton>
      </header>
      <Empty className="min-h-0 flex-1 border-0 p-4">
        <EmptyMedia variant="icon">
          <SquareTerminal />
        </EmptyMedia>
        <EmptyTitle>终端还没接上</EmptyTitle>
        <EmptyDescription>{TXT_NEED_PTY}</EmptyDescription>
      </Empty>
    </section>
  );
}
