import { SLOT_CTX_HOST, type HostCard } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@hx/ui/ui/item";
import { Container, Copy, Info, LineChart, RefreshCw, Server, Settings2, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useUser } from "../../app/hooks";
import { go, nav } from "../../app/router";
import { LIVE_WINDOW_MS, LOCALE } from "../../core/constants";
import { nameOf, resources, unitOf } from "../../core/resources";
import { TimeSeries } from "../../charts/TimeSeries";
import type { SeriesDef } from "../../charts/timechart";
import { KitBlock, KitFold, KitPage, KitQuiet, KitRow, KitRowGroup, KitSection } from "../kit";
import type { KitMenuItem } from "../kit/KitMenu";
import { PluginSlot } from "../pview/Slot";
import { HostAutoUpdate } from "./HostAuto";
import { HostActivity, HostTrends } from "./HostActivity";
import { bytes, DASH } from "./host-model";
import { agentDenied, ScopeFix } from "./ProbeDialogs";

// 主机详情页 #/res/hosts/<探针名> (#416 #14, 对照安卓 ResHostPage): 页头 (名字, 在线状态, 系统 · IP · 探针版本, 终端与更新),
// 活动卡 (含 24 小时在线), 主机信息, CPU / 内存走势, 全部实时指标 (折叠), 管理 (自动更新, Docker, 删除), 插件 (host.detail 插槽)
const PERCENT = "%";
const ACTION_TERM = "打开终端";
const ACTION_DELETE = "删除主机";
const ACTION_UPDATE = "更新探针";
// 早期探针不认远程更新, 页头给更新命令 (与安卓同一条命令)
const ACTION_COPY = "复制更新命令";

type Act = Extract<KitMenuItem, { onSelect: () => void }>;
const isAct = (i: KitMenuItem): i is Act => typeof i === "object" && "onSelect" in i;

function status(h: HostCard, online: boolean): string {
  const i = h.info;
  return [online ? "" : `${new Date(h.seen).toLocaleString(LOCALE)} 离线`, i.ip, [i.os, i.arch].filter(Boolean).join(" "), i.pv === undefined ? "探针旧版" : `探针 v${i.pv}`]
    .filter(Boolean)
    .join(" · ");
}

export function HostDetail({ subject, h, online, actions }: { subject: string; h?: HostCard; online: boolean; actions: (h: HostCard, online: boolean) => KitMenuItem[] }) {
  const owner = useUser()?.role === "owner";
  const back = () => go({ name: "res", tab: "hosts" });
  if (!h)
    return (
      <KitPage title={subject} sub="没有这台主机" icon={<Server />} back={back}>
        <KitQuiet icon={<Server />}>没有找到这台主机, 可能已被删除</KitQuiet>
      </KitPage>
    );
  const acts = actions(h, online)
    .filter(isAct)
    .filter((a) => !a.hidden);
  const term = acts.find((a) => a.label === ACTION_TERM);
  const update = acts.find((a) => a.label.startsWith(ACTION_UPDATE));
  const copy = acts.find((a) => a.label === ACTION_COPY);
  const del = acts.find((a) => a.label === ACTION_DELETE);
  return (
    <KitPage
      title={
        <span className="flex items-center gap-2">
          {h.info.hostname ?? subject}
          <Badge variant="outline" dot={online ? "success" : "muted"} live={online}>
            {online ? "在线" : "离线"}
          </Badge>
        </span>
      }
      sub={status(h, online)}
      icon={<Server />}
      back={back}
      actions={
        <>
          {copy && (
            <Button size="sm" variant="outline" onClick={copy.onSelect}>
              <Copy />
              {copy.label}
            </Button>
          )}
          {update && (
            <Button size="sm" variant="outline" onClick={update.onSelect}>
              <RefreshCw />
              {update.label}
            </Button>
          )}
          {term && (
            <Button size="sm" onClick={term.onSelect}>
              <SquareTerminal />
              {term.label}
            </Button>
          )}
        </>
      }
    >
      {agentDenied(h) && <ScopeFix subject={subject} shell={h.info.shell === true} />}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-8">
          <HostActivity h={h} online={online} />
        </div>
        <div className="col-span-4">
          <HostInfo h={h} />
        </div>
      </div>
      <HostTrends h={h} online={online} />
      <AllMetrics subject={subject} />
      {owner && (
        <KitBlock title="管理" icon={<Settings2 />}>
          <ItemGroup className="-mx-2">
            <HostAutoUpdate h={h} />
            {online && h.info.shell && (
              <Item asChild>
                <a href="#/res/docker" onClick={() => nav("res", "docker")}>
                  <ItemMedia variant="icon">
                    <Container />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>Docker</ItemTitle>
                    <ItemDescription>按 compose 项目看容器, 日志与配置文件</ItemDescription>
                  </ItemContent>
                </a>
              </Item>
            )}
            {del && (
              <Item>
                <ItemMedia variant="icon">
                  <Trash2 className="text-destructive" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>删除主机</ItemTitle>
                  <ItemDescription>吊销这台主机的 key, 卡片和历史状态一并清掉; 探针要在主机上另外卸载</ItemDescription>
                </ItemContent>
                <ItemActions reveal="always">
                  <Button size="sm" variant="destructive" onClick={del.onSelect}>
                    删除
                  </Button>
                </ItemActions>
              </Item>
            )}
          </ItemGroup>
        </KitBlock>
      )}
      <PluginSlot slot="host.detail" ctx={{ [SLOT_CTX_HOST]: subject }} />
    </KitPage>
  );
}

/** 主机信息: 一行一项, 值在右侧。 */
function HostInfo({ h }: { h: HostCard }) {
  const i = h.info;
  const rows: [string, string][] = [
    ["主机名", i.hostname ?? DASH],
    ["探针名", h.subject],
    ["系统", [i.os, i.arch].filter(Boolean).join(" ") || DASH],
    ["CPU", i.cores ? `${i.cores} 核` : DASH],
    ["内存", i.memTotal ? bytes(i.memTotal) : DASH],
    ["磁盘", i.diskTotal ? bytes(i.diskTotal) : DASH],
    ["IP", i.ip ?? DASH],
    ["开机时间", i.bootAt ? new Date(i.bootAt).toLocaleString(LOCALE) : DASH],
    ["探针版本", i.pv === undefined ? "旧版 (不认远程更新)" : `v${i.pv}`],
  ];
  return (
    <KitBlock title="主机信息" icon={<Info />}>
      <KitRowGroup>
        {rows.map(([k, v]) => (
          <KitRow key={k} title={k} value={<span className="font-sans text-sm font-normal">{v}</span>} />
        ))}
      </KitRowGroup>
    </KitBlock>
  );
}

// 字段集合只在出现新字段时变, 不随每个点重渲染
function useFields(subject: string): string[] {
  const buf = resources.buffer(subject);
  const [fields, setFields] = useState(() => buf.fields());
  useEffect(() => {
    setFields(buf.fields());
    return buf.changed.on(() => setFields((old) => (old.length === buf.fields().length ? old : buf.fields())));
  }, [buf]);
  return fields;
}

/** 全部实时指标: 按单位分组的时序图, 默认收起。 */
function AllMetrics({ subject }: { subject: string }) {
  const fields = useFields(subject);
  const groups = useMemo(() => {
    const by = new Map<string, SeriesDef[]>();
    fields.forEach((f, i) => {
      const u = unitOf(f);
      by.set(u, [...(by.get(u) ?? []), { key: f, label: nameOf(f), color: i }]);
    });
    return [...by.entries()].sort(([a], [b]) => Number(b === PERCENT) - Number(a === PERCENT));
  }, [fields]);
  const buf = resources.buffer(subject);
  if (!groups.length) return null;
  return (
    <KitBlock title="实时指标" icon={<LineChart />} hint={`最近 ${LIVE_WINDOW_MS / 60_000} 分钟, 页面开着时探针推来的每一点`}>
      <KitFold title={`${fields.length} 项指标`} summary={groups.map(([, defs]) => defs.map((d) => d.label).join(" / ")).join(" · ")}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-5">
          {groups.map(([unit, defs]) => (
            <KitSection key={unit || "-"} title={defs.map((d) => d.label).join(" / ")} summary={unit ? `单位 ${unit}` : undefined}>
              <TimeSeries source={buf} series={defs} unit={unit} windowMs={LIVE_WINDOW_MS} yMax={unit === PERCENT ? 100 : undefined} />
            </KitSection>
          ))}
        </div>
      </KitFold>
    </KitBlock>
  );
}
