import {
  localTimeZone,
  PATH_GITHUB_ACTIVITY,
  PATH_GITHUB_DAILY,
  PATH_GITHUB_HEATMAP,
  PATH_GITHUB_REPOS,
  type GithubActivityResult,
  type GithubDailyResult,
  type GithubHeatmap,
  type GithubReposResult,
  type Severity,
} from "@hx-aioa/protocol";
import { AlertTriangle, ChartNoAxesColumn, CircleCheck } from "lucide-react";
import { useState } from "react";
import { useResources, useUser } from "../../app/hooks";
import { link } from "../../app/router";
import { api } from "../../core/auth";
import type { DataItem, DataLane } from "../../core/bell-model";
import { seen } from "../../core/seen";
import { useMounts } from "../../core/slots";
import { ago } from "../chat/agent-status";
import { KIT_TEXT, KitBlock, KitChevron, KitQuiet, KitRow, KitRowGroup, KitSection, type KitTone } from "../kit";
import { BotBoard } from "../overview/BotBoard";
import { DispatchPausedNotice } from "../overview/DispatchPause";
import { Heat } from "../overview/gh/Heat";
import { Today } from "../overview/gh/Today";
import { CARD_SLOT, PluginCards } from "../overview/PluginCards";
import { CfToday, Devices } from "../overview/Server";
import { useOnce } from "../resources/useOnce";

// 铃铛数据道 (#582, 对齐安卓 #574 BellData.kt): 未确认的严重 / 警告事件是最上面的紧凑行 (点开算确认并跳到那条消息, 多了折叠), 下面是旧总览的设备, GitHub, CF 与插件卡片, 没数据的段自己不出
const TONE_OF: Partial<Record<Severity, KitTone>> = { critical: "danger", warning: "warning" };
// 告警行最多先列几条, 其余收进 "还有 N 条"; 右侧说明超过这么多字截断, 免得挤掉标题
const ALERTS_SHOWN = 2;
const CAPTION_MAX = 14;
const GITHUB_DAYS = 14;
const startOfToday = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();
const tzMin = () => -new Date().getTimezoneOffset();
const caption = (s: string) => (s.length > CAPTION_MAX ? `${s.slice(0, CAPTION_MAX)}…` : s);

/** 数据道: lane.overview 为真时告警下面接全局总览, 否则只列本项目的告警, 没有就空态。 */
export function BellData({ lane, onDone }: { lane: DataLane; onDone: () => void }) {
  const { alerts, overview } = lane;
  // Agent 看板 (#1146) 项目内外都排最上面, 同安卓数据道
  if (!overview && !alerts.length)
    return (
      <div className="flex flex-col gap-3 [&>*]:shrink-0 [&>.contents>*]:h-auto [&>.contents>*]:shrink-0">
        <DispatchPausedNotice />
        <BotBoard />
        <KitQuiet icon={<CircleCheck />} tone="success">
          本项目没有未处理的告警
        </KitQuiet>
      </div>
    );
  return (
    <div className="flex flex-col gap-3 [&>*]:shrink-0 [&>.contents>*]:h-auto [&>.contents>*]:shrink-0">
      {/* 派活急停着 (#2491): 同总览顶部, 手机外壳的总览在这里 */}
      <DispatchPausedNotice />
      <BotBoard />
      {alerts.length > 0 && (
        <KitBlock title="未处理告警" icon={<AlertTriangle />} count={alerts.length} danger={lane.badge > 0}>
          <AlertRows alerts={alerts} onDone={onDone} />
        </KitBlock>
      )}
      {overview &&
        (alerts.length > 0 ? (
          <KitSection title="总览">
            <Overview />
          </KitSection>
        ) : (
          <Overview />
        ))}
    </div>
  );
}

/** 点一行: 记已看, 先就地关弹层 (不留弹层开着的历史), 有群再跳到那条消息。 */
// 告警跳到它所在的群 (有 seq 时定位到那条); 左键先记已看并收起铃铛, 中键在新标签页开
const alertHref = (d: DataItem): string | undefined => (d.channel ? link("chat", ...(d.seq > 0 ? [d.channel, String(d.seq)] : [d.channel])) : undefined);
function seeAlert(d: DataItem, onDone: () => void): void {
  seen.mark(d.ids.length ? d.ids : [d.id]);
  onDone();
}

function AlertRows({ alerts, onDone }: { alerts: DataItem[]; onDone: () => void }) {
  const [all, setAll] = useState(false);
  const rest = alerts.length - ALERTS_SHOWN;
  return (
    <KitRowGroup>
      {(all ? alerts : alerts.slice(0, ALERTS_SHOWN)).map((d) => (
        <KitRow
          key={d.id}
          title={d.title}
          sub={`${d.group} · ${ago(d.ts)}`}
          value={caption(d.sub)}
          media={<AlertTriangle className={KIT_TEXT[TONE_OF[d.severity] ?? "muted"]} />}
          icon
          href={alertHref(d)}
          onOpen={() => seeAlert(d, onDone)}
          attrs={{ "data-alert": d.id }}
        />
      ))}
      {rest > 0 && <KitRow title={all ? "收起" : `还有 ${rest} 条`} value={<KitChevron open={all} />} arrow={false} onOpen={() => setAll(!all)} />}
    </KitRowGroup>
  );
}

/** 全局总览: 复用旧总览的件, 各自没数据不出; 一件都没有时给空态。GitHub 几个请求与 DevBoard 一样并发, 仓库读到了才画。 */
function Overview() {
  const owner = useUser()?.role === "owner";
  const { hosts } = useResources();
  const tz = encodeURIComponent(localTimeZone());
  const repos = useOnce("bell-gh-repos", () => api<GithubReposResult>(PATH_GITHUB_REPOS));
  const heat = useOnce("bell-gh-heat", () => api<GithubHeatmap>(`${PATH_GITHUB_HEATMAP}?tz=${tz}`));
  const daily = useOnce("bell-gh-daily", () => api<GithubDailyResult>(`${PATH_GITHUB_DAILY}?days=${GITHUB_DAYS}&tz=${tzMin()}`));
  const act = useOnce("bell-gh-act", () => api<GithubActivityResult>(`${PATH_GITHUB_ACTIVITY}?since=${startOfToday()}`));
  const cards = useMounts(CARD_SLOT).length > 0;
  const gh = repos.data !== null;
  if (!hosts.length && !owner && !cards && !gh && !repos.busy)
    return (
      <KitQuiet icon={<ChartNoAxesColumn />}>
        还没有可看的设备, GitHub 或插件卡片
      </KitQuiet>
    );
  return (
    <div className="flex flex-col gap-3 [&>*]:shrink-0 [&>.contents>*]:h-auto [&>.contents>*]:shrink-0">
      {hosts.length > 0 && <Devices hint={false} />}
      {gh && <Heat first={heat.data} />}
      {gh && <Today repos={repos.data} daily={daily.data} act={act.data} streak={false} />}
      {owner && <CfToday />}
      <PluginCards />
    </div>
  );
}
