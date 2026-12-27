import { triggerView, PATH_CHAT_MESSAGES, QUERY_BEFORE, QUERY_LIMIT, type ChatAgent, type ChatMessages } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "../../../app/nav-link";
import { link } from "../../../app/router";
import { api, fill } from "../../../core/auth";
import { chats, textOf, type Message } from "../../../core/chats";
import { shortTime } from "../../ChatList";
import { agentStats, spanText, STAT_DAYS } from "../agent-stats";
import { hintId } from "../reveal";
import { ago } from "../agent-status";
import { KitLoading } from "../../kit";

const clock = (t: number) => new Date(t).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
// 今天 18:33 / 明天 09:00 / 12-02 09:00
const dayClock = (t: number, now: number) => (sameDay(t, now) ? `今天 ${clock(t)}` : sameDay(t, now + 86_400_000) ? `明天 ${clock(t)}` : `${new Date(t).getMonth() + 1}-${new Date(t).getDate()} ${clock(t)}`);
const leftToday = (ts: number[], now: number) => ts.filter((t) => sameDay(t, now)).length;
function until(t: number, now: number): string {
  const m = Math.max(0, Math.round((t - now) / 60_000));
  if (m < 1) return "1 分钟内";
  if (m < 60) return `${m} 分钟后`;
  if (m < 1440) return `${Math.floor(m / 60)} 小时后`;
  return `${Math.floor(m / 1440)} 天后`;
}
// 拉多少条最近消息来算数据 (服务端单页上限 500)
const STATS_LIMIT = 500;
const PCT = 100;

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="px-1 text-xs font-medium text-muted-foreground">{title}</h4>
      <div className="flex flex-col divide-y divide-border/60 rounded-xl border border-border bg-card/40">{children}</div>
    </section>
  );
}

// href 行是链接 (左键先 onNav 再本页走, 中键新标签页, #856)
function Row({ k, v, href, onNav }: { k: string; v: ReactNode; href?: string; onNav?: () => void }) {
  const body = (
    <>
      <span className="w-24 shrink-0 text-muted-foreground">{k}</span>
      <span className="min-w-0 flex-1 break-words text-foreground">{v}</span>
      {href && <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
    </>
  );
  return href ? (
    <NavLink href={href} onNav={onNav} className="flex items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/60">
      {body}
    </NavLink>
  ) : (
    <div className="flex items-center gap-3 px-3 py-2.5 text-sm">{body}</div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border border-border bg-card/40 p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold tabular-nums text-foreground">{value}</span>
      {sub && <span className="text-[11px] text-muted-foreground">{sub}</span>}
    </div>
  );
}

function Bars({ data, labels, tip }: { data: number[]; labels: string[]; tip: (i: number) => string }) {
  const max = Math.max(1, ...data);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex h-24 items-end gap-1">
        {data.map((n, i) => (
          <div key={i} title={tip(i)} className="flex h-full flex-1 items-end">
            <div className="w-full rounded-t bg-primary/70 transition-[height] duration-500" style={{ height: `${Math.max(n ? 6 : 2, (n / max) * PCT)}%`, opacity: n ? 1 : 0.25 }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground tabular-nums">
        {labels.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
    </div>
  );
}

/** 运行与数据: 触发方式, 上次 / 下次, 报到, 版本, 近 14 天发言, 时段分布, 回复率, 最近发言 (对照安卓 AgentRuns.kt)。 */
export function AgentRunsTab({ channel, a, now, onLeave }: { channel: string; a: ChatAgent; now: number; onLeave: () => void }) {
  const [items, setItems] = useState<Message[] | null>(null);
  useEffect(() => {
    let live = true;
    const q = `${QUERY_BEFORE}=${Number.MAX_SAFE_INTEGER}&${QUERY_LIMIT}=${STATS_LIMIT}`;
    api<ChatMessages>(`${fill(PATH_CHAT_MESSAGES, channel)}?${q}`)
      .then((r) => live && setItems(r.messages.filter((m): m is Message => m.kind !== "metric")))
      .catch(() => live && setItems((chats.thread(channel)?.items as Message[] | undefined) ?? []));
    return () => {
      live = false;
    };
  }, [channel]);
  const s = items ? agentStats(a, items, now) : null;
  const run = a.trigger ? triggerView(a.trigger, a.lastRun, now) : null;
  const skills = a.skills ? Object.entries(a.skills.skills).map(([k, v]) => `${k} ${v}`).join(", ") : undefined;

  return (
    <div className="flex flex-col gap-5">
      <Section title="运行 (Agent 上报)">
        <Row
          k="触发方式"
          v={
            <span className="flex flex-wrap items-center gap-2">
              {a.trigger ? `${a.trigger.expr}${a.trigger.tz ? ` · ${a.trigger.tz}` : ""}` : a.skills ? "还没上报" : "还没装 skill, 仍用旧的专属指令; 重新接入后改用 skill"}
              {run?.parsed && (
                <Badge variant="outline" dot={run.late ? "destructive" : "success"}>
                  {run.late ? "未按时运行" : "正常"}
                </Badge>
              )}
            </span>
          }
        />
        {a.trigger && <Row k="下次触发" v={run?.parsed && run.next ? `${clock(run.next)} (${until(run.next, now)}) · 今天还有 ${leftToday(run.upcoming, now)} 次` : `无法推算 (${a.trigger.expr})`} />}
        {run?.parsed && run.upcoming.length > 1 && <Row k="接下来" v={run.upcoming.slice(1).map((t) => dayClock(t, now)).join(" · ")} />}
        {run?.late && run.expected && <Row k="应在" v={`${dayClock(run.expected, now)} 触发, 还没运行`} />}
        <Row k="上次运行" v={a.lastRun ? `${ago(a.lastRun, now)} · ${shortTime(a.lastRun)}${s && a.handled !== undefined ? ` · 待处理 ${s.backlog}` : ""}` : "还没有"} />
        <Row k="最近活跃" v={a.active ? ago(a.active, now) : "还没有"} />
        <Row k="最近报到" v={a.joined ? `${ago(a.joined, now)}${a.client ? ` · ${a.client}` : ""}` : "还没报到"} />
      </Section>

      <Section title="版本">
        <Row k="skill" v={skills ?? "没上报 (用接口直接接入)"} />
        {a.skills && <Row k="接入版本" v={`它装的 ${a.skills.setup} · 当前 ${a.setup ?? a.skills.setup}`} />}
      </Section>

      <Section title={`数据 (本群最近 ${items?.length ?? "..."} 条消息${s?.span ? `, 约 ${spanText(s.span)}` : ""})`}>
        {!s ? (
          <KitLoading />
        ) : (
          <div className="flex flex-col gap-4 p-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Tile label="它的发言" value={String(s.total)} />
              <Tile label="回复率" value={s.asked ? `${Math.round((s.replied / s.asked) * PCT)}%` : "-"} sub={`${s.replied} / ${s.asked} 条真人消息`} />
              <Tile label="回复用时" value={s.median !== undefined ? spanText(s.median) : "-"} sub="中位数" />
              <Tile label="待处理" value={a.handled === undefined ? "-" : String(s.backlog)} sub={a.handled === undefined ? "没有处理游标" : "游标之后的真人消息"} />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">近 {STAT_DAYS} 天每天发言</span>
              <Bars data={s.days.map((d) => d.n)} labels={[s.days[0]!.day, s.days[s.days.length - 1]!.day]} tip={(i) => `${s.days[i]!.day}: ${s.days[i]!.n} 条`} />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">一天里什么时候在说话</span>
              <Bars data={s.hours} labels={["0 点", "6", "12", "18", "23 点"]} tip={(i) => `${i} 点: ${s.hours[i]} 条`} />
            </div>
          </div>
        )}
      </Section>

      {s && s.last.length > 0 && (
        <Section title="最近发言">
          {s.last.map((m) => (
            <Row
              key={m.id}
              k={shortTime(m.ts)}
              v={<span className="line-clamp-2">{textOf(m)}</span>}
              href={link("chat", channel, String(m.seq))}
              onNav={() => {
                hintId(m.seq, m.id);
                onLeave();
              }}
            />
          ))}
        </Section>
      )}
    </div>
  );
}
