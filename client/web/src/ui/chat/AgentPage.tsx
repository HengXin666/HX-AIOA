import { triggerView, PATH_CHAT_AGENT, PATH_CHAT_AGENT_PROMPT, PATH_CHAT_AGENT_ROTATE, PATH_CHAT_MESSAGES, QUERY_BEFORE, QUERY_LIMIT, type ChatMessages, type OnboardResult } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@hx/ui/ui/sheet";
import { Switch } from "@hx/ui/ui/switch";
import { ChevronRight, Copy, FileText, LogOut, Pencil, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { usePresence } from "../../app/hooks";
import { nav } from "../../app/router";
import { api, fill } from "../../core/auth";
import { chats, textOf, titleOf, type Message } from "../../core/chats";
import { shortTime } from "../ChatList";
import { AgentFace } from "./AgentFace";
import { AgentForm, PromptDialog } from "./AgentSettings";
import { agentStats, spanText, STAT_DAYS } from "./agent-stats";
import { ago, agentStatus } from "./agent-status";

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
const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
// 拉多少条最近消息来算数据 (服务端单页上限 500)
const STATS_LIMIT = 500;
const PCT = 100;

function Section({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">
        {title}
        {extra}
      </h4>
      <div className="flex flex-col divide-y divide-border/60 rounded-xl border border-border bg-card/40">{children}</div>
    </section>
  );
}

function Row({ k, v, onClick, icon }: { k: string; v: ReactNode; onClick?: () => void; icon?: ReactNode }) {
  const body = (
    <>
      <span className="w-24 shrink-0 text-muted-foreground">{k}</span>
      <span className="min-w-0 flex-1 break-words text-foreground">{v}</span>
      {onClick && (icon ?? <ChevronRight className="size-4 shrink-0 text-muted-foreground" />)}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="flex items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/60">
      {body}
    </button>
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

const readsNames = (channel: string, reads: string[]) =>
  [channel, ...reads.filter((r) => r !== channel)].map((c) => (c === channel ? "本群" : chats.meta(c) ? titleOf(chats.meta(c)!) : c)).join(", ");

/**
 * 群 Agent 设置页 (#185, 对照安卓 agents/AgentSettings.kt + AgentRuns.kt): 头像菜单, 资料卡, 群资料里的 Agent 都进这一页。
 * 基本 (名字, 可读的群, 插件, 接法), 运行 (触发方式, 上次 / 下次, 活跃, 报到), 版本 (skill, 大更新自动执行), 数据 (近 14 天发言,
 * 时段分布, 回复率与用时, 待处理), 最近发言, 接入 (复制 / 查看接入语, 重新接入), 移出。
 */
export function AgentPage({ channel, keyId, onClose }: { channel: string; keyId: string; onClose: () => void }) {
  const meta = chats.meta(channel);
  const index = meta?.agents?.findIndex((a) => a.keyId === keyId) ?? -1;
  const a = index >= 0 ? meta!.agents![index]! : undefined;
  const pres = usePresence(channel);
  const [items, setItems] = useState<Message[] | null>(null);
  const [edit, setEdit] = useState(false);
  const [result, setResult] = useState<{ title: string; prompt: string; key?: string } | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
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
  useEffect(() => {
    if (meta && !a) onClose();
  }, [meta, a, onClose]);
  if (!a) return null;

  const st = agentStatus(a, pres.listening.some((l) => l.id === a.keyId), now);
  const s = items ? agentStats(a, items, now) : null;
  const run = a.trigger ? triggerView(a.trigger, a.lastRun, now) : null;
  const prompt = () => void api<{ prompt: string }>(fill(PATH_CHAT_AGENT_PROMPT, channel, a.keyId)).then((r) => setResult({ title: `${a.name} 的接入语`, prompt: r.prompt }), err);
  const copyPrompt = () =>
    void api<{ prompt: string }>(fill(PATH_CHAT_AGENT_PROMPT, channel, a.keyId))
      .then((r) => navigator.clipboard.writeText(r.prompt))
      .then(() => toast.success("接入语已复制"), err);
  const patch = (p: Record<string, unknown>) => void api(fill(PATH_CHAT_AGENT, channel, a.keyId), { method: "PATCH", body: JSON.stringify(p) }).catch(err);
  const skills = a.skills ? Object.entries(a.skills.skills).map(([k, v]) => `${k} ${v}`).join(", ") : undefined;

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border">
          <div className="flex items-center gap-3 pr-6">
            <span className="scale-125 pl-1">
              <AgentFace sourceId={a.sourceId} index={index} />
            </span>
            <div className="min-w-0 flex-1 pl-2">
              <SheetTitle className="truncate">{a.name}</SheetTitle>
              <SheetDescription className="truncate">
                {st.line}
                {a.joined ? (a.pending ? " · 指令待更新" : " · 指令已同步") : ""}
              </SheetDescription>
            </div>
            <Badge variant="outline" dot={st.dot}>
              {st.label}
            </Badge>
          </div>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
          {st.note && <p className="rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-foreground">{st.note}</p>}
          <Section title="基本">
            <Row k="名字" v={a.name} onClick={() => setEdit(true)} icon={<Pencil className="size-4 text-muted-foreground" />} />
            <Row k="可读的群" v={readsNames(channel, a.reads)} onClick={() => setEdit(true)} />
            {a.plugin && <Row k="插件" v={a.plugin} />}
            <Row k="接法" v={a.mode === "push" ? "仅推送 (用它自己的定时跑, 只往群里推结果)" : "完整接入"} />
          </Section>

          <Section title="运行 (Agent 上报)">
            <Row
              k="触发方式"
              v={
                <span className="flex flex-wrap items-center gap-2">
                  {a.trigger ? `${a.trigger.expr}${a.trigger.tz ? ` · ${a.trigger.tz}` : ""}` : a.skills ? "还没上报" : "还没装 skill, 仍用旧的专属指令; 重新接入后改用 skill"}
                  {run?.parsed &&
                    (run.late ? (
                      <Badge variant="outline" dot="destructive">
                        未按时运行
                      </Badge>
                    ) : (
                      <Badge variant="outline" dot="success">
                        正常
                      </Badge>
                    ))}
                </span>
              }
            />
            {a.trigger && (
              <Row
                k="下次触发"
                v={run?.parsed && run.next ? `${clock(run.next)} (${until(run.next, now)}) · 今天还有 ${leftToday(run.upcoming, now)} 次` : `无法推算 (${a.trigger.expr})`}
              />
            )}
            {run?.parsed && run.upcoming.length > 1 && <Row k="接下来" v={run.upcoming.slice(1).map((t) => dayClock(t, now)).join(" · ")} />}
            {run?.late && run.expected && <Row k="应在" v={`${dayClock(run.expected, now)} 触发, 还没运行`} />}
            <Row k="上次运行" v={a.lastRun ? `${ago(a.lastRun, now)} · ${shortTime(a.lastRun)}${s && a.handled !== undefined ? ` · 待处理 ${s.backlog}` : ""}` : "还没有"} />
            <Row k="最近活跃" v={a.active ? ago(a.active, now) : "还没有"} />
            <Row k="最近报到" v={a.joined ? `${ago(a.joined, now)}${a.client ? ` · ${a.client}` : ""}` : "还没报到"} />
          </Section>

          <Section title={`数据 (本群最近 ${items?.length ?? "..."} 条消息${s?.span ? `, 约 ${spanText(s.span)}` : ""})`}>
            {!s ? (
              <p className="p-3 text-xs text-muted-foreground">加载中</p>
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
                  onClick={() => {
                    onClose();
                    nav("chat", channel, String(m.seq));
                  }}
                />
              ))}
            </Section>
          )}

          <Section title="版本">
            <Row k="skill" v={skills ?? "没上报 (用接口直接接入)"} />
            {a.skills && <Row k="接入版本" v={String(a.setup ?? a.skills.setup)} />}
            <div className="flex items-center gap-3 px-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block text-foreground">大更新自动执行</span>
                <span className="block text-xs text-muted-foreground">开着时遇到大版本自己运行 hxaioa update (只装官方 release 并校验 sha256); 关着时等你在群里回 "同意更新"。</span>
              </span>
              <Switch checked={Boolean(a.autoMajor)} onCheckedChange={(v) => patch({ autoMajor: v })} />
            </div>
          </Section>

          <Section title="接入">
            <Row k="复制接入语" v="装命令行, 登录, 装 skill, 建定时任务" onClick={copyPrompt} icon={<Copy className="size-4 text-muted-foreground" />} />
            <Row k="查看指令" v="完整的接入语" onClick={prompt} icon={<FileText className="size-4 text-muted-foreground" />} />
            <ConfirmDialog
              trigger={
                <button type="button" className="flex items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/60">
                  <span className="w-24 shrink-0 text-muted-foreground">重新接入</span>
                  <span className="min-w-0 flex-1 text-foreground">作废旧密钥, 换一份新的接入语</span>
                  <RefreshCw className="size-4 text-muted-foreground" />
                </button>
              }
              title={`重新接入 ${a.name}?`}
              description="旧密钥立即作废, 要把新的接入语发给 Agent 才能继续工作。"
              confirmLabel="重新接入"
              tone="destructive"
              onConfirm={() =>
                api<OnboardResult>(fill(PATH_CHAT_AGENT_ROTATE, channel, a.keyId), { method: "POST" }).then(
                  (r) => setResult({ title: `重新接入 ${a.name}`, prompt: r.prompt, key: r.key }),
                  err,
                )
              }
            />
          </Section>

          <ConfirmDialog
            trigger={
              <Button variant="outline" className="self-start text-destructive">
                <LogOut />
                移出本群
              </Button>
            }
            title={`移出 ${a.name}?`}
            description="它的密钥会立即作废, 已发的消息保留。"
            confirmLabel="移出"
            tone="destructive"
            onConfirm={() =>
              api(fill(PATH_CHAT_AGENT, channel, a.keyId), { method: "DELETE" }).then(() => {
                toast.success(`已移出 ${a.name}`);
                onClose();
              }, err)
            }
          />
        </div>
        {edit && (
          <AgentForm
            channel={channel}
            agent={a}
            onClose={() => setEdit(false)}
            onSubmit={async (p) => {
              await api(fill(PATH_CHAT_AGENT, channel, a.keyId), { method: "PATCH", body: JSON.stringify({ name: p.name, reads: p.reads }) });
              setEdit(false);
            }}
          />
        )}
        {result && <PromptDialog {...result} onClose={() => setResult(null)} />}
      </SheetContent>
    </Sheet>
  );
}

