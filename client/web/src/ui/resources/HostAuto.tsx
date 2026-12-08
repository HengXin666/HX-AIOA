import { PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@hx/ui/ui/item";
import { Switch } from "@hx/ui/ui/switch";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useUser } from "../../app/hooks";
import { setProbeAuto } from "../../core/probes";

const TXT_AUTO = "自动更新";
const TXT_AUTO_HINT = "服务端有新版探针时, 这台一上线就自动更新; 新版自检不过会留旧版, 6 小时后再试。";
const TXT_AUTO_LEGACY = "这台是不认远程更新的早期探针, 先在那台机器上跑一次更新命令。";

// 主机详情 "管理" 里的自动更新一行: 只给主账号; 离线也能设, 上线时生效
export function HostAutoUpdate({ h }: { h: HostCard }) {
  const owner = useUser()?.role === "owner";
  const [busy, setBusy] = useState(false);
  if (!owner) return null;
  const legacy = h.info.pv === undefined;
  const flip = async (on: boolean) => {
    setBusy(true);
    try {
      const r = await setProbeAuto(h.subject, on);
      if (!on) toast.success("已关闭自动更新");
      else if (r.sent) toast.success(`已开启自动更新, 正在更新到 v${PROBE_VERSION}`);
      else toast.success("已开启自动更新");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Item>
      <ItemMedia variant="icon">
        <RefreshCw />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{TXT_AUTO}</ItemTitle>
        <ItemDescription lines={2}>{legacy ? TXT_AUTO_LEGACY : TXT_AUTO_HINT}</ItemDescription>
      </ItemContent>
      <ItemActions reveal="always">
        <Switch aria-label={TXT_AUTO} checked={h.auto === true} disabled={busy || legacy} onCheckedChange={(c) => void flip(c === true)} />
      </ItemActions>
    </Item>
  );
}
