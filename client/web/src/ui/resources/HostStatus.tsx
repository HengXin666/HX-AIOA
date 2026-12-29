import { FIELD_CPU, FIELD_DISK, FIELD_MEM, FIELD_RX, FIELD_TX, PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { AlertTriangle, ArrowUpCircle, CheckCircle2, Copy, Hourglass, PowerOff, RefreshCw, Trash2 } from "lucide-react";
import { LOCALE } from "../../core/constants";
import { isLegacy, isStale } from "../../core/probe-version";
import { reinstallCommand } from "../../core/probes";
import { KitBlock, KitRow, KitRowGroup, type KitTone } from "../kit";
import { KIT_ALERT } from "../kit/tone";
import { copyText } from "../kit/KitMenu";
import { kitToast } from "../kit/feedback";
import { Beats } from "./HostActivity";
import { DASH, HOST_POINT, hostFace, sinceOf, type HostVals } from "./host-model";
import { AlertChip, pctOf } from "./host-parts";
import { ProbeUpdateBadge, useProbeUpdates } from "./ProbeUpdateBar";
import { rate } from "./ProbeCard";

// 主机详情顶部的状态条 (切点 ui.res.hosts.status), 离线处置卡 (ui.res.hosts.offline) 与旧版探针卡 (ui.res.hosts.upgrade):
// 告警只按最新读数 (与主机墙同一个 hostFace), 离线只写探针真报过的东西 (最后在线时刻, 最后快照, 24 小时心跳), 动作复用主机菜单的同一份
const when = (ts: number) => new Date(ts).toLocaleString(LOCALE, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export function HostStatus({ h, online, v }: { h: HostCard; online: boolean; v: HostVals }) {
  const face = hostFace(h, online, v);
  let tone: KitTone = "success";
  let icon = <CheckCircle2 />;
  let title = "无告警";
  let body = <span>CPU {pctOf(v.cpu)} · 内存 {pctOf(v.mem)} · 磁盘 {pctOf(v.disk)}, 都在 80% 以下</span>;
  if (face.state === "offline") {
    tone = "default";
    icon = <PowerOff />;
    title = `离线 ${sinceOf(h.seen)}`;
    body = <span>最后在线 {when(h.seen)} · 下面的读数是最后一次快照, 不算告警</span>;
  } else if (face.state === "empty") {
    tone = "primary";
    icon = <Hourglass />;
    title = "在线, 还没有读数";
    body = <span>等探针首次推送; 早期探针可能不报指标, 更新后就有</span>;
  } else if (face.alerts.length) {
    tone = face.alerts.some((a) => a.tone === "danger") ? "danger" : "warning";
    icon = <AlertTriangle />;
    title = `当前 ${face.alerts.length} 项告警`;
    body = (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <AlertChip subject={h.subject} face={face} seen={h.seen} />
        <span>按最新读数: 80% 起黄, 90% 起红, 温度 85°C 起; 点某一项看它的走势</span>
      </span>
    );
  }
  return (
    <Alert variant={KIT_ALERT[tone]} data-point={HOST_POINT.status}>
      {icon}
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{body}</AlertDescription>
    </Alert>
  );
}

/** 离线处置: 离线多久, 最后在线, 最后快照, 24 小时心跳; 主人才有 复制重装命令 / 删除主机 */
export function OfflineCard({ h, owner, onDelete }: { h: HostCard; owner: boolean; onDelete?: () => void }) {
  const last = h.last?.values ?? {};
  const has = (f: string) => last[f] !== undefined;
  const snap = [
    has(FIELD_CPU) && `CPU ${pctOf(last[FIELD_CPU])}`,
    has(FIELD_MEM) && `内存 ${pctOf(last[FIELD_MEM])}`,
    has(FIELD_DISK) && `磁盘 ${pctOf(last[FIELD_DISK])}`,
    (has(FIELD_RX) || has(FIELD_TX)) && `↓ ${rate(last[FIELD_RX])}  ↑ ${rate(last[FIELD_TX])}`,
  ].filter(Boolean);
  const copy = () => {
    copyText(reinstallCommand(), "重装命令");
    kitToast.info("在那台机器上用安装时的同一用户跑一次: 沿用已装配置, 重新下载并拉起探针");
  };
  return (
    <div className="contents" data-point={HOST_POINT.offline}>
      <KitBlock
        title="离线处置"
        icon={<PowerOff />}
        hint="机器关机, 断网或探针进程退出都会离线; 机器还在就跑一次重装命令, 不要了就删除"
        action={
          owner && (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={copy}>
                <Copy />
                复制重装命令
              </Button>
              {onDelete && (
                <Button size="sm" variant="outline" className="text-destructive" onClick={onDelete}>
                  <Trash2 />
                  删除主机
                </Button>
              )}
            </div>
          )
        }
      >
        <KitRowGroup>
          <KitRow title="离线多久" value={<span className="font-sans text-sm font-normal">{sinceOf(h.seen)}</span>} />
          <KitRow title="最后在线" value={<span className="font-sans text-sm font-normal tabular-nums">{new Date(h.seen).toLocaleString(LOCALE)}</span>} />
          <KitRow
            title="最后快照"
            sub={h.last ? `${when(h.last.ts)} 上报` : "探针没留下快照"}
            value={<span className="font-sans text-sm font-normal tabular-nums">{snap.length ? snap.join(" · ") : DASH}</span>}
          />
        </KitRowGroup>
        <Beats h={h} online={false} />
      </KitBlock>
    </div>
  );
}

/** 旧版探针 (状态条下一条横条): 当前与最新版本; 在线的可更新探针一键更新 (同主机菜单的 更新探针), 早期探针或离线时复制更新命令 */
export function UpgradeCard({ h, online, owner, onUpdate, onCopy }: { h: HostCard; online: boolean; owner: boolean; onUpdate?: () => void; onCopy?: () => void }) {
  const legacy = isLegacy(h);
  const run = useProbeUpdates();
  if (!legacy && !isStale(h)) return null;
  const copy =
    onCopy ??
    (() => {
      copyText(reinstallCommand(), "更新命令");
      kitToast.info("在那台机器上用安装时的同一用户跑一次, 之后就能在这里一键更新");
    });
  const how = legacy ? "早期探针不认远程更新, 要在那台机器上跑一次更新命令" : online ? "新版先在旁边下载并自检, 通过才切换, 失败保留旧版; 切换时探针重启几秒" : "主机离线, 上线后才能一键更新; 也可以在那台机器上用安装时的同一用户跑一次更新命令";
  return (
    <Alert variant="warning" data-point={HOST_POINT.upgrade}>
      <ArrowUpCircle />
      <AlertTitle>
        旧版探针 {legacy ? "早期探针 (不报版本)" : `v${h.info.pv}`} · 最新 v{PROBE_VERSION}
      </AlertTitle>
      <AlertDescription>{how}</AlertDescription>
      {owner && (
        <AlertAction className="flex items-center gap-2">
          {run?.items.some((u) => u.subject === h.subject) && <ProbeUpdateBadge h={h} />}
          <Button size="sm" variant="outline" onClick={copy}>
            <Copy />
            复制更新命令
          </Button>
          {!legacy && online && onUpdate && (
            <Button size="sm" onClick={onUpdate}>
              <RefreshCw />
              一键更新
            </Button>
          )}
        </AlertAction>
      )}
    </Alert>
  );
}
