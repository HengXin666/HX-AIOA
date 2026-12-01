import { PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { RefreshCw, RefreshCwOff, SquareTerminal, Terminal, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useUser } from "../../app/hooks";
import { nav } from "../../app/router";
import { probeUpdates } from "../../core/probe-updates";
import { deleteProbe, reinstallCommand, setProbeAuto } from "../../core/probes";
import { copyText, type MenuItem } from "../kit/PointMenu";

// 主机的管理项 (#184): 更新探针 / 删除主机, 只给主账号; 主机页与总览设备小卡共用
export function useHostActions(onDeleted?: () => void) {
  const owner = useUser()?.role === "owner";
  const [drop, setDrop] = useState<HostCard | null>(null);
  const items = (h: HostCard, online: boolean): MenuItem[] => {
    if (!owner) return [];
    // 没有 pv 的是更早的探针, 不认远程更新, 只能在那台机器上重装一次
    const legacy = h.info.pv === undefined;
    const stale = !legacy && (h.info.pv ?? 0) < PROBE_VERSION;
    return [
      "sep",
      // 打开终端页并新开一个这台主机的标签 (#126)
      { label: "打开终端", icon: SquareTerminal, hidden: !h.info.shell || !online, onSelect: () => nav("res", "term", h.subject) },
      {
        label: stale ? "更新探针 (有新版本)" : "更新探针",
        icon: RefreshCw,
        hidden: legacy || !online,
        // 与 "全部更新" 走同一条路, 主机页顶部显示这一台的进度
        onSelect: () => probeUpdates.start([h]),
      },
      {
        label: h.auto ? "关闭自动更新" : "开启自动更新",
        icon: h.auto ? RefreshCwOff : RefreshCw,
        hidden: legacy,
        onSelect: () =>
          void setProbeAuto(h.subject, !h.auto).then(
            (r) => toast.success(r.auto ? (r.sent ? `已开启自动更新, 正在更新到 v${PROBE_VERSION}` : "已开启自动更新") : "已关闭自动更新"),
            (e: Error) => toast.error(e.message),
          ),
      },
      {
        label: "复制更新命令",
        icon: Terminal,
        hidden: !legacy,
        onSelect: () => {
          copyText(reinstallCommand(), "更新命令");
          toast.info("旧探针不认远程更新: 在那台机器上用安装时的同一用户跑一次, 之后就能在这里点更新");
        },
      },
      { label: "删除主机", icon: Trash2, danger: true, onSelect: () => setDrop(h) },
    ];
  };
  const node = (
    <ConfirmDialog
      open={!!drop}
      onOpenChange={(v) => !v && setDrop(null)}
      title={`删除主机 ${drop?.info.hostname ?? drop?.subject ?? ""}?`}
      description="会吊销这台主机的 key, 探针立刻断开且再也连不上, 卡片和历史状态一并清掉。机器上的探针程序要卸载的话, 在那台机器上把安装命令的参数换成 --uninstall。"
      confirmLabel="删除"
      tone="destructive"
      onConfirm={async () => {
        if (!drop) return;
        await deleteProbe(drop.subject);
        toast.success("主机已删除");
        setDrop(null);
        onDeleted?.();
      }}
    />
  );
  return { items, node };
}

// 详情抽屉里的同一组操作, 做成按钮 (手机上没有右键)
export function HostButtons({ items }: { items: MenuItem[] }) {
  const shown = items.filter((i): i is Extract<MenuItem, { onSelect: () => void }> => typeof i === "object" && "onSelect" in i && !i.hidden);
  if (!shown.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {shown.map(({ label, icon: Icon, danger, onSelect }) => (
        <Button key={label} size="sm" variant={danger ? "destructive" : "outline"} onClick={onSelect}>
          {Icon && <Icon />}
          {label}
        </Button>
      ))}
    </div>
  );
}
