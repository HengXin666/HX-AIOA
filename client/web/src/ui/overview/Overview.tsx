import { badgeTotal } from "@hx-aioa/protocol";
import { Stagger, StaggerItem } from "@hx/ui/motion";
import { NumberRoll } from "@hx/ui/text/number-roll";
import { Card } from "@hx/ui/ui/card";
import { Activity, BellRing, MessageSquare, Server, type LucideIcon } from "lucide-react";
import { AgentIcon } from "../kit";
import type { ReactNode } from "react";
import {
  useAttention,
  useChats,
  useFeed,
  useResources,
  useUser,
} from "../../app/hooks";
import { link } from "../../app/router";
import { chats } from "../../core/chats";
import { CLOUD_AGENT_LABEL, LOCALE } from "../../core/constants";
import { useNotifyView } from "../../core/notify";
import { Agents } from "./Agents";
import { BotBoard } from "./BotBoard";
import { DispatchFailsBlock } from "../cloudagent/DispatchFails";
import { DispatchPausedNotice } from "./DispatchPause";
import { Hosts } from "./Hosts";
import { Sources } from "./Insights";
import { Layer } from "./Layers";
import { openNeedMe } from "../shell/SidebarFly";
import { useNeedMe } from "../bell/use-need-me";
import { TONE, tint } from "../kit";
import { PluginCards } from "./PluginCards";
import { Pulse } from "./Pulse";
import { Rhythm } from "./Rhythm";
import { ServerBoard } from "./Server";

const INT = { maximumFractionDigits: 0 } as const;

// 总览 (对照安卓 OverviewPage + OverviewV2, #121 #138 #155 #167): 日常 / 服务器由侧栏树切换, GitHub 是资源下的独立页; 五项计数, 然后需要我放在最前, 活跃, 消息来源, 正在发生, 值得一看, 云 Agent, 资源。
// 中性底色, 颜色只表达状态; 只放所有人都有的内置内容, 插件 (待办, GitHub 等) 不进这里, 除非用户自己添加了插件的总览卡片 (#214 插槽 overview.card)。
export default function Overview({ board }: { board: "daily" | "server" }) {
  const owner = useUser()?.role === "owner";
  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
        <p className="text-sm text-muted-foreground">
          {new Date().toLocaleDateString(LOCALE, {
            month: "long",
            day: "numeric",
            weekday: "long",
          })}
        </p>
        {/* 派活急停着 (#2491): 常驻提示, 右侧恢复; 没暂停不画 */}
        <DispatchPausedNotice />
        <Stats />
        {board === "server" && owner ? <ServerBoard /> : <Daily />}
        {board === "daily" && <PluginCards />}
      </div>
    </div>
  );
}

// 日常看板: 1280 起 12 列, 2K / 4K (3xl) 起同一行多放几块
function Daily() {
  return (
    <Stagger
      className="grid grid-flow-row-dense grid-cols-1 gap-4 xl:grid-cols-12"
      gap={0.04}
    >
      {/* 需要我只在侧栏顶部一处 (#2426), 这里不再画一份 */}
      <StaggerItem className="xl:col-span-12 3xl:col-span-9">
        <Pulse />
      </StaggerItem>
      {/* 任务看板 (#1146): 排在需要我与脉搏之后, 第一屏就看得到 */}
      <StaggerItem className="xl:col-span-12 3xl:col-span-8">
        <BotBoard />
      </StaggerItem>
      {/* 派活没接成 (#1294): 四类计数与名单, 拒接过的标出来 */}
      <StaggerItem className="xl:col-span-6 3xl:col-span-4">
        <DispatchFailsBlock />
      </StaggerItem>
      <StaggerItem className="xl:col-span-4 3xl:col-span-3">
        <Sources />
      </StaggerItem>
      <StaggerItem className="xl:col-span-4 3xl:col-span-4">
        <Layer priority="happening" />
      </StaggerItem>
      <StaggerItem className="xl:col-span-4 3xl:col-span-3">
        <Layer priority="worth_reading" />
      </StaggerItem>
      <StaggerItem className="xl:col-span-7 3xl:col-span-5">
        <Rhythm />
      </StaggerItem>
      <StaggerItem className="xl:col-span-5 3xl:col-span-4 empty:hidden">
        <Agents />
      </StaggerItem>
      <StaggerItem className="xl:col-span-12 3xl:col-span-12">
        <Hosts />
      </StaggerItem>
    </Stagger>
  );
}

function Stats() {
  const att = useAttention();
  // 数字与侧栏 "需要我" 同一份 (#2426): 两处红点不再各算一份
  const need = useNeedMe().length;
  const snap = useFeed();
  const { hosts, probes } = useResources();
  useChats();
  const nv = useNotifyView();
  const tasks = Object.values(snap.tasks);
  const running = tasks.filter((t) => t.state === "running").length;
  const metas = chats.ordered();
  // 角标只读 chats.badge (#527), 总数只加没免打扰的 (规则 6)
  const unread = badgeTotal(metas.map((c) => chats.badge(c.channel, nv)));
  const agents = metas.reduce((n, c) => n + (c.agents?.length ?? 0), 0);
  const groups = metas.filter((c) => c.agents?.length).length;
  const live = new Set(probes);
  const up = hosts.filter((h) => live.has(h.subject) || h.online).length;
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
      <Stat
        label="需要我"
        icon={BellRing}
        tone={need ? TONE.danger : TONE.success}
        value={need}
        alert={need > 0}
        hint={
          att.waiting.length
            ? `${att.waiting.length} 个任务等你确认`
            : "没有等你确认的任务"
        }
        onClick={openNeedMe}
      />
      <Stat
        label="任务在跑"
        icon={Activity}
        tone={TONE.primary}
        value={running}
        hint={`共 ${tasks.length} 个任务`}
        to={link("agent")}
      />
      <Stat
        label="未读消息"
        icon={MessageSquare}
        tone={TONE.amber}
        value={unread}
        hint={`${metas.length} 个会话`}
        to={link("chat")}
      />
      <Stat
        label="主机在线"
        icon={Server}
        tone={TONE.teal}
        value={up}
        suffix={hosts.length ? ` / ${hosts.length}` : undefined}
        hint={hosts.length ? `${hosts.length - up} 台离线` : "还没有探针"}
        to={link("res")}
      />
      <Stat
        label={CLOUD_AGENT_LABEL}
        icon={AgentIcon}
        tone={TONE.accent}
        value={agents}
        hint={`分布在 ${groups} 个群`}
        to={link("chat")}
      />
    </div>
  );
}

type StatProps = {
  label: string;
  icon: LucideIcon;
  tone: string;
  value: number;
  suffix?: string;
  hint: ReactNode;
  alert?: boolean;
  to?: string;
  onClick?: () => void;
};

// 一项计数: 说明 + 着色图标块 (对照安卓), 大号等宽数字, 一行补充; 需要我不为 0 时数字变红
function Stat({
  label,
  icon: Icon,
  tone,
  value,
  suffix,
  hint,
  alert,
  to,
  onClick,
}: StatProps) {
  const body = (
    <Card className="h-full gap-2 py-4 transition-colors hover:bg-muted/40">
      <div className="flex items-center justify-between px-4 text-xs text-muted-foreground">
        <span>{label}</span>
        <span
          className="grid size-7 place-items-center rounded-md [&_svg]:size-3.5"
          style={{ color: tone, background: tint(tone) }}
        >
          <Icon />
        </span>
      </div>
      <div className="flex items-baseline px-4">
        <NumberRoll
          value={value}
          format={INT}
          className={`text-2xl font-semibold tracking-tight tabular-nums ${alert ? "text-destructive" : ""}`}
        />
        {suffix && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {suffix}
          </span>
        )}
      </div>
      <div className="truncate px-4 text-xs text-muted-foreground">{hint}</div>
    </Card>
  );
  return to ? (
    <a href={to} className="block rounded-xl">
      {body}
    </a>
  ) : (
    <button
      type="button"
      onClick={onClick}
      className="block rounded-xl text-left"
    >
      {body}
    </button>
  );
}
