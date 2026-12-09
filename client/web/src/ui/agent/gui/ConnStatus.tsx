import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { ROUTE_KIND_HINT, ROUTE_KIND_NAME, ROUTE_ORDER, TXT_RELAY_HINT, TXT_RELAY_NAME } from "../../../agentgui/constants";
import { useAgHub, useConn, usePairs } from "../../../agentgui/hooks";
import { useLinkState } from "../../../app/hooks";
import { optsState, reloadOpts, useOptsVersion } from "../../../agentgui/opts";
import { getPair, routeBlock } from "../../../agentgui/pairs";
import type { Route } from "../../../agentgui/types";
import { ClientIcon } from "./ClientIcon";
import { RouteBadge } from "./parts";
import { KitLoading } from "../../kit";

type Tone = "success" | "warning" | "destructive" | "muted" | "info";
const DOT: Record<Tone, string> = { success: "bg-success", warning: "bg-warning", destructive: "bg-destructive", muted: "bg-muted-foreground/40", info: "bg-info" };

// 一行: 状态点 + 名字 + 右侧状态 + 下面一行说明
function Row({ tone, name, state, hint, icon, action }: { tone: Tone; name: string; state: ReactNode; hint?: string; icon?: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex gap-2 px-3 py-1.5">
      {icon ? <span className="mt-0.5 grid size-4 shrink-0 place-items-center [&_svg]:size-3.5">{icon}</span> : <span className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[tone]}`} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="min-w-0 flex-1 truncate text-foreground">{name}</span>
          <span className={`shrink-0 text-xs ${tone === "destructive" ? "text-destructive" : tone === "success" ? "text-success" : "text-muted-foreground"}`}>{state}</span>
        </span>
        {hint && <span className="break-all text-xs text-muted-foreground">{hint}</span>}
      </span>
      {action}
    </li>
  );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="border-t py-1 first:border-t-0">
      <div className="flex items-center px-3 pt-1 pb-0.5 text-xs text-muted-foreground">
        <span className="flex-1">{title}</span>
        {action}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

// 四种连法逐一说清: 本机 / 局域网 / 内网穿透 三条直连 (按序试), 都不通时经 Hub 中继 (只能审批)
function routeRow(kind: string, routes: Route[], cur: Route | null, live: boolean, skipped: { route: Route; why: string }[]) {
  const mine = routes.filter((r) => r.kind === kind);
  const name = ROUTE_KIND_NAME[kind] ?? kind;
  if (!mine.length) return <Row key={kind} tone="muted" name={name} state="未配置" hint={ROUTE_KIND_HINT[kind]} />;
  if (live && cur && mine.some((r) => r.url === cur.url)) return <Row key={kind} tone="success" name={name} state="正在使用" hint={cur.url} />;
  const why = mine.map((r) => skipped.find((s) => s.route.url === r.url)?.why || routeBlock(r)).find(Boolean);
  if (why) return <Row key={kind} tone="muted" name={name} state="这台设备用不了" hint={why} />;
  return <Row key={kind} tone={live ? "info" : "warning"} name={name} state={live ? "备用" : "没连上"} hint={mine.map((r) => r.url).join(", ")} />;
}

/** 顶栏的连接状态: 徽标说现在走哪条路, 点开看四种连法与各 Agent 的模型读取情况 (全局一眼看清) */
export function ConnStatus({ host }: { host: string }) {
  usePairs();
  useOptsVersion();
  const c = useConn(host);
  const hub = useAgHub();
  const link = useLinkState();
  if (!host) return null;
  const routes = getPair(host)?.routes ?? [];
  const live = c.state === "ready";
  const hubHost = hub.hosts.find((h) => h.subject === host);
  const hubDown = link !== "online";
  const relay = hubDown ? { tone: "destructive" as Tone, state: link === "connecting" ? "Hub 连接中" : "Hub 未连接", hint: `${TXT_RELAY_HINT}; Hub 断开时审批卡片与推送也收不到` } : hub.err ? { tone: "destructive" as Tone, state: "Hub 连不上", hint: hub.err } : hubHost?.online ? { tone: (live ? "info" : "success") as Tone, state: live ? "备用" : "正在使用", hint: TXT_RELAY_HINT } : { tone: "muted" as Tone, state: hub.loaded ? "主机未上报" : <KitLoading inline label="正在读取 Hub 状态" />, hint: TXT_RELAY_HINT };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label="连接状态" className="inline-flex shrink-0 items-center rounded-md px-1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
          <RouteBadge route={c.route} state={c.state} />
          {hubDown && <span aria-label="Hub 未连接" title="Hub 未连接" className="ml-1 size-1.5 rounded-full bg-destructive" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0 text-sm">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <span className="min-w-0 flex-1 truncate font-medium">{host}</span>
          <Button size="xs" variant="ghost" onClick={() => c.c.kick()}>
            <RefreshCw />
            重连
          </Button>
        </div>
        {c.err && !live && <p className="border-b px-3 py-1.5 text-xs text-warning">{c.err}</p>}
        <Section title="连接方式 (按顺序试)">
          {ROUTE_ORDER.map((k) => routeRow(k, routes, c.route, live, c.skipped))}
          <Row tone={relay.tone} name={TXT_RELAY_NAME} state={relay.state} hint={relay.hint} />
        </Section>
        <Section title="Agent 与模型">
          {!live && <Row tone="muted" name="直连后才能读" state="" />}
          {live &&
            c.instances.map((i) => {
              const s = optsState(host, i.id);
              const tone: Tone = s.err ? "destructive" : s.loading ? "info" : s.models ? "success" : "muted";
              const state = s.err ? "读不到模型" : s.loading ? <KitLoading inline label="正在读取模型" /> : s.models ? `${s.models} 个模型` : "未读取";
              return (
                <Row
                  key={i.id}
                  tone={tone}
                  name={i.name}
                  state={state}
                  hint={s.err || undefined}
                  icon={<ClientIcon of={i} />}
                  action={
                    (s.err || !s.models) &&
                    !s.loading && (
                      <Button size="icon-xs" variant="ghost" aria-label={`重新读取 ${i.name} 的模型`} onClick={() => void reloadOpts(c.c, host, i.id)}>
                        <RefreshCw />
                      </Button>
                    )
                  }
                />
              );
            })}
        </Section>
        {c.caps === null && live && <Badge variant="outline" className="m-3 mt-0">探针版本旧, 重装后功能更全</Badge>}
      </PopoverContent>
    </Popover>
  );
}
