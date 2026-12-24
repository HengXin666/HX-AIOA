import { Button } from "@hx/ui/ui/button";
import { Snowflake, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { STORAGE_HINT_FROZEN } from "../core/constants";
import { link } from "../core/link";

const isChromium = () => /Chrome|Edg\//.test(navigator.userAgent);

// 浏览器省资源把本页冻结/丢弃过且回来没连着 (#1301): 引导把本站设为始终活跃; 关掉就不再出现
export function FrozenHint() {
  const frozen = useSyncExternalStore((fn) => link.frozen.on(fn), () => link.wasFrozen);
  const [closed, setClosed] = useState(() => !!localStorage.getItem(STORAGE_HINT_FROZEN));
  if (!frozen || closed) return null;
  const close = () => {
    localStorage.setItem(STORAGE_HINT_FROZEN, "1");
    setClosed(true);
  };
  const host = location.host;
  return (
    <div className="mx-3 mb-2 flex items-start gap-2 rounded-lg border border-border bg-card p-2 text-xs" role="status">
      <Snowflake className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p className="flex-1 text-muted-foreground">
        {isChromium()
          ? `浏览器为省内存冻结过本页, 连接因此断开。打开设置 → 性能 → "始终让这些网站保持活跃状态", 添加 ${host}。`
          : `浏览器冻结过本页, 连接因此断开。在浏览器的省电/省内存设置里把 ${host} 设为例外。`}
      </p>
      <Button size="icon-sm" variant="ghost" aria-label="不再提示" onClick={close}>
        <X />
      </Button>
    </div>
  );
}
