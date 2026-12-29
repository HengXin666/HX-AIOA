import type { HostCard } from "@hx-aioa/protocol";
import { KitStats } from "../kit";
import { HOST_POINT, hostSummary, rateOf, type HostVals } from "./host-model";

// 主机墙顶部汇总 (哪吒总览卡的紧凑版, 三种排法都有): 主机, 在线, 离线, 告警 (>= 90% 的在线主机), 网络合计 (切点 ui.res.hosts.summary)
export function HostSummary({ list, isOnline, valuesOf }: { list: HostCard[]; isOnline: (h: HostCard) => boolean; valuesOf: (h: HostCard) => HostVals }) {
  const s = hostSummary(list, isOnline, valuesOf);
  return (
    <div className="min-w-0 flex-1 rounded-xl border border-border bg-card px-4 py-2.5" data-point={HOST_POINT.summary}>
      <KitStats
        items={[
          { label: "主机", value: s.total },
          { label: "在线", value: s.online, tone: "success" },
          { label: "离线", value: s.offline, tone: "muted" },
          { label: "告警", value: s.alerts, tone: s.alerts ? "danger" : "muted", hint: "CPU / 内存 / 磁盘任一项到 90% 的在线主机" },
          { label: "网络 (在线合计)", value: `↓ ${rateOf(s.rx)}  ↑ ${rateOf(s.tx)}`, tone: "primary" },
        ]}
      />
    </div>
  );
}
