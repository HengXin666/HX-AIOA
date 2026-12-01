import { PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { ArrowUpCircle, Copy, RotateCw, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { reinstallCommand } from "../../core/probes";
import { finished, isLegacy, isStale, probeUpdates, shareOf, type HostUpd } from "../../core/probe-updates";
import { copyText } from "../kit/PointMenu";

export const useProbeUpdates = () => useSyncExternalStore((fn) => probeUpdates.changed.on(fn), probeUpdates.snapshot);

const STATE_TEXT = (u: HostUpd): string => {
  if (u.state === "sending") return "已发出";
  if (u.state === "download") return u.total ? `下载 ${u.done ?? 0}/${u.total}` : "下载中";
  if (u.state === "restart") return "自检通过, 重启中";
  if (u.state === "done") return "已是新版";
  return `失败: ${u.err ?? "未知原因"}`;
};
const DOT = { sending: "muted", download: "info", restart: "info", done: "success", error: "destructive" } as const;

// 单台主机卡片上的小标: 更新中显示阶段, 否则有新版时提示
export function ProbeUpdateBadge({ h }: { h: HostCard }) {
  const run = useProbeUpdates();
  const u = run?.items.find((x) => x.subject === h.subject);
  if (u) return <Badge variant="outline" dot={DOT[u.state]} className="self-start" title={u.err}>探针{STATE_TEXT(u)}</Badge>;
  // 已是新版: 开了自动更新也标出来, 一眼看到开关状态
  if (!isStale(h)) return h.auto ? <Badge variant="outline" className="self-start">自动更新</Badge> : null;
  return (
    <Badge variant="outline" dot="info" className="self-start">
      探针 v{h.info.pv} 可更新到 v{PROBE_VERSION}
      {h.auto ? " · 已开自动更新" : ""}
    </Badge>
  );
}

// 主机页顶部 (#206): 有旧版探针时整页提示, 一键全部更新, 更新中显示整体进度与每台的阶段
export function ProbeUpdateBar({ hosts, isOnline }: { hosts: HostCard[]; isOnline: (h: HostCard) => boolean }) {
  const run = useProbeUpdates();
  if (run) return <RunBar items={run.items} />;
  const stale = hosts.filter(isStale);
  const ready = stale.filter(isOnline);
  const offline = stale.length - ready.length;
  const legacy = hosts.filter((h) => isLegacy(h) && isOnline(h));
  if (!stale.length && !legacy.length) return null;
  return (
    <Alert variant="info">
      <ArrowUpCircle />
      <AlertTitle>{stale.length ? `${stale.length} 台主机的探针有新版本 v${PROBE_VERSION}` : `${legacy.length} 台主机是很早的探针`}</AlertTitle>
      <AlertDescription>
        <p>新版先在旁边下载并自检, 通过才切换, 失败就保留旧版; 切换时探针重启几秒, 正在打开的终端会断开。</p>
        {offline > 0 && <p>其中 {offline} 台离线, 上线后再更新。</p>}
        {legacy.length > 0 && <p>{legacy.length} 台是不认远程更新的早期探针, 要在那台机器上跑一次更新命令。</p>}
      </AlertDescription>
      <AlertAction className="flex gap-2">
        {legacy.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => copyText(reinstallCommand(), "更新命令")}>
            <Copy />
            复制更新命令
          </Button>
        )}
        {ready.length > 0 && (
          <Button size="sm" onClick={() => probeUpdates.start(ready)}>
            <ArrowUpCircle />
            全部更新 ({ready.length})
          </Button>
        )}
      </AlertAction>
    </Alert>
  );
}

function RunBar({ items }: { items: HostUpd[] }) {
  const total = items.length;
  const done = items.filter((u) => u.state === "done").length;
  const failed = items.filter((u) => u.state === "error").length;
  const over = items.every(finished);
  const pct = Math.round((items.reduce((s, u) => s + shareOf(u), 0) / Math.max(total, 1)) * 100);
  const title = over ? `探针更新完成: ${done} 台成功${failed ? `, ${failed} 台失败 (旧版照常在线)` : ""}` : `正在更新探针 ${done}/${total}`;
  return (
    <Alert variant={over ? (failed ? "warning" : "success") : "info"}>
      <ArrowUpCircle />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <Progress value={pct} size="sm" tone={failed ? "warning" : over ? "success" : "default"} className="flex-1" aria-label="整体进度" />
          <span className="w-10 text-right text-xs tabular-nums">{pct}%</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {items.map((u) => (
            <Badge key={u.subject} variant="outline" dot={DOT[u.state]} title={u.err}>
              {u.name} · {STATE_TEXT(u)}
            </Badge>
          ))}
        </div>
      </AlertDescription>
      {over && (
        <AlertAction className="flex gap-2">
          {failed > 0 && (
            <Button size="sm" variant="outline" onClick={() => probeUpdates.retryFailed()}>
              <RotateCw />
              重试失败的
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => probeUpdates.dismiss()}>
            <X />
            关闭
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
