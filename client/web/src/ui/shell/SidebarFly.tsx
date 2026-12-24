import { DM_PROJECT_NAME, POINT_WORK_GLOBAL, type PresenceEntry, type TaskSnapshot } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Activity, AtSign, BellRing, Bot, CheckCheck, Inbox, ListChecks, type LucideIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useAttention, useChats, useFeed, useWorkingAgents } from "../../app/hooks";
import { link, nav } from "../../app/router";
import { chats, textOf, titleOf } from "../../core/chats";
import { useNotifyView } from "../../core/notify";
import { pageAlert } from "../../core/page-alert";
import { findProject, projectKeyOf, useProjects } from "../../core/projects";
import { seen } from "../../core/seen";
import type { CollabItem } from "../../core/bell-model";
import { useAnswer } from "../agent/useAnswer";
import { choicesOf } from "../agent/task-opts";
import { ago } from "../chat/agent-status";
import { shortTime } from "../ChatList";
import { KitAvatar, KitOrbit, KitQuiet, KitRow, KitRowGroup } from "../kit";
import { AgentFace } from "../chat/AgentFace";
import { railRows, useAgentTalk } from "../chat/agent-rail";
import { cardsOf } from "../chat/AgentWork";
import { AgentRailList } from "../chat-view";
import { ctx, useCtxSnap } from "../../core/ctx";
import { useBell } from "../bell/use-bell";

// 侧栏的右侧弹层 (#736): 需要我 / 进行中 / 收件箱都从侧栏右缘向右弹出, 只列真数据, 不改当前页; 点里面的一条才跳转
// 切点 (#578 P4 落地时按 id 包 withPoint): ui.shell.status (状态芯片), ui.shell.need (需要我弹层), ui.shell.running (进行中弹层), ui.shell.inbox (收件箱)
// 行到侧栏外缘 = 分组内边距 8 + inset 外边距 8, 再留 2px, 弹层贴着侧栏右缘
export const FLY_OFFSET = 18;
const FLY_CLASS = "max-h-[70vh] w-[24rem] overflow-y-auto p-2";
const MAX_SHOWN = 99;
const HIDE_IN_ICON = "group-data-[collapsible=icon]:hidden";
// 点锚点 (芯片, 收件箱行) 本身不算点外面, 否则 "点外面关上" 后 onClick 又把它打开
const keepOn = (id: string) => (e: { target: EventTarget | null; preventDefault: () => void }) => {
  if (e.target instanceof Element && e.target.closest(`[data-fly-anchor="${id}"]`)) e.preventDefault();
};
const capped = (n: number) => (n > MAX_SHOWN ? `${MAX_SHOWN}+` : String(n));

type Fly = "need" | "run" | null;

// 进行中 = Agent 任务里在跑的, 与总览 "任务在跑" 同一份 (feed 快照, 有本机缓存)
function useRunning(): TaskSnapshot[] {
  const snap = useFeed();
  return useMemo(() => Object.values(snap.tasks).filter((t) => t.state === "running").sort((a, b) => b.updated - a.updated), [snap]);
}

function FlyHead({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="flex h-8 items-center gap-2 px-2">
      <span className="flex-1 text-sm font-medium">{title}</span>
      {action}
    </div>
  );
}

function Chip({ icon: Icon, label, n, tone, on }: { icon: LucideIcon; label: string; n: number; tone: "destructive" | "success"; on: () => void }) {
  return (
    <SidebarMenuItem className="w-auto">
      <SidebarMenuButton
        data-tall
        tooltip={`${label} ${n}`}
        aria-label={`${label} ${n}`}
        onClick={on}
        className="h-7 w-auto gap-1 rounded-lg border border-sidebar-border px-1.5 text-xs group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:p-0!"
      >
        <Icon className="size-3.5! shrink-0" />
        <span className={`font-medium text-muted-foreground ${HIDE_IN_ICON}`}>{label}</span>
        <span className={`font-semibold tabular-nums text-foreground ${HIDE_IN_ICON}`}>{capped(n)}</span>
        {n > 0 && (
          <span className="flex group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-1 group-data-[collapsible=icon]:right-1">
            <LiveDot tone={tone} live={tone === "success"} />
          </span>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** 需要我 / 进行中 两枚芯片; 点开右侧弹层 (同一个锚点: 整行, 弹层贴侧栏右缘)。 */
export function StatusPair() {
  const [fly, setFly] = useState<Fly>(null);
  const need = useBell().collab;
  const running = useRunning();
  // 进行中 = 在跑的 Agent 任务 + 各群此刻在工作的 Agent (#773), 与左下角同一份, 两处数字一致
  const working = useWorkingAgents();
  const toggle = (f: Exclude<Fly, null>) => setFly(fly === f ? null : f);
  // 和它的窗口挂在弹层外: 点一行先收起弹层, 窗口还在
  const [withTalk, talkDialog] = useAgentTalk();
  return (
    <>
    {talkDialog}
    <Popover open={fly !== null} onOpenChange={(o) => !o && setFly(null)}>
      <PopoverAnchor asChild>
        <SidebarMenu data-fly-anchor="status" className="flex-row flex-wrap gap-1 group-data-[collapsible=icon]:flex-col">
          <Chip icon={BellRing} label="需要我" n={need.length} tone="destructive" on={() => toggle("need")} />
          <Chip icon={Activity} label="进行中" n={running.length + working.length} tone="success" on={() => toggle("run")} />
        </SidebarMenu>
      </PopoverAnchor>
      <PopoverContent side="right" align="start" sideOffset={FLY_OFFSET} className={FLY_CLASS} onInteractOutside={keepOn("status")}>
        {fly === "need" && <NeedList items={need} done={() => setFly(null)} />}
        {fly === "run" && <RunList tasks={running} working={working} withTalk={withTalk} done={() => setFly(null)} />}
      </PopoverContent>
    </Popover>
    </>
  );
}

// 需要我 = 铃铛协作道 (#270, 同安卓 rememberNeeds): 等我回答的任务, 成员发的 need_me 事件, @我 且未读的会话
function NeedList({ items, done }: { items: CollabItem[]; done: () => void }) {
  const snap = useFeed();
  const att = useAttention();
  const [answer, dialog] = useAnswer();
  const openEvent = (it: CollabItem) => {
    const hit = att.items.find((x) => x.ev.id === it.id);
    seen.mark([...(hit?.ids ?? []), it.id]);
    // 地址在行的 href 上 (中键新标签页, #856); 这里只做左键在本页打开前的事: 记已读, 去会话时先切到它所在项目, 收起浮层
    if (it.channel && it.go === "chat") pageAlert.open(it.channel);
    done();
  };
  const row = (it: CollabItem) => {
    if (it.kind === "task") {
      const t = snap.tasks[it.id];
      const c = t && choicesOf(t);
      const sent = snap.pending[it.id];
      return (
        <KitRow
          key={`t:${it.id}`}
          title={it.title}
          sub={it.meta}
          media={<ListChecks />}
          icon
          value={ago(it.ts)}
          href={it.href}
          onOpen={() => {
            if (it.channel) pageAlert.open(it.channel);
            done();
          }}
          actions={
            sent ? (
              <span className="text-xs text-muted-foreground">已提交</span>
            ) : t && c ? (
              <>
                {c.once && (
                  <Button size="xs" onClick={() => answer(t, c.once!)}>
                    {c.onceLabel}
                  </Button>
                )}
                <Button size="xs" variant="outline" onClick={() => answer(t, c.deny)}>
                  {c.deny.label}
                </Button>
              </>
            ) : undefined
          }
        />
      );
    }
    const chat = it.kind === "chat";
    return (
      <KitRow
        key={`${it.kind}:${it.id}`}
        title={it.title}
        sub={it.meta}
        lines={1}
        media={chat ? <AtSign /> : <BellRing />}
        icon
        value={ago(it.ts)}
        href={it.href || undefined}
        external={it.open?.to === "url"}
        onOpen={() => {
          if (!chat) return openEvent(it);
          if (it.channel) pageAlert.open(it.channel);
          done();
        }}
      />
    );
  };
  return (
    <>
      <FlyHead title={`需要我 · ${items.length}`} />
      {items.length ? (
        <KitRowGroup>{items.map(row)}</KitRowGroup>
      ) : (
        <KitQuiet icon={<CheckCheck />} tone="success">
          没有等你回应的事
        </KitQuiet>
      )}
      {dialog}
    </>
  );
}

function RunList({ tasks, working, withTalk, done }: { tasks: TaskSnapshot[]; working: Working[]; withTalk: WithTalk; done: () => void }) {
  const snap = useFeed();
  // 任务在哪个会话就链到哪, 不知道就链到 Agent 工作台 (中键新标签页, #856); 左键先切项目再收起浮层
  const taskHref = (t: TaskSnapshot) => {
    const ch = snap.taskChannel[t.id];
    return ch ? link("chat", ch) : link("agent");
  };
  const beforeTask = (t: TaskSnapshot) => {
    const ch = snap.taskChannel[t.id];
    if (ch) pageAlert.open(ch);
    done();
  };
  return (
    <>
      <FlyHead
        title={`进行中 · ${tasks.length + working.length}`}
        action={
          <Button asChild size="xs" variant="ghost" onClick={done}>
            <a href={link("agent")}>Agent 工作台</a>
          </Button>
        }
      />
      {working.length > 0 && <WorkRows items={working} withTalk={withTalk} done={done} />}
      {tasks.length ? (
        <KitRowGroup>
          {tasks.map((t) => (
            <KitRow
              key={t.id}
              title={t.title}
              sub={[t.agent, t.progress !== undefined ? `${Math.round(t.progress * 100)}%` : ""].filter(Boolean).join(" · ")}
              lines={1}
              media={<Activity />}
              icon
              value={ago(t.updated)}
              href={taskHref(t)}
              onOpen={() => beforeTask(t)}
            />
          ))}
        </KitRowGroup>
      ) : working.length ? null : (
        <KitQuiet icon={<Activity />}>没有在跑的 Agent 任务</KitQuiet>
      )}
    </>
  );
}

type Mail = { channel: string; title: string; where: string; preview: string; ts: number; n: number; photo?: string };

// 收件箱 = 跨全部项目, 提醒判定说要提醒我的会话 (默认 @我 与我接入的 Agent 回的话, 同安卓与系统推送; 群 > 域 > 全局可改), 按最后一条倒序
export function useInbox(): Mail[] {
  const list = useChats();
  const nv = useNotifyView();
  const { view } = useProjects();
  return useMemo(() => {
    const out: Mail[] = [];
    for (const c of list.chats) {
      const last = list.last[c.channel];
      const msgs = chats.recent(c.channel);
      const n = nv.badge(c, msgs).alerts;
      if (n <= 0) continue;
      const key = projectKeyOf(view, c.channel);
      out.push({ channel: c.channel, title: titleOf(c), where: findProject(view, key)?.name ?? DM_PROJECT_NAME, preview: last ? (textOf(last).split("\n")[0] ?? "") : "", ts: last?.ts ?? c.updated, n, photo: c.avatar });
    }
    return out.sort((a, b) => b.ts - a.ts);
  }, [list, nv, view]);
}

/** 工作台第一行: 收件箱 (角标 = 提醒数), 点开右侧弹层, 每行可单独标为已读。 */
/** 工作台第二项 (#17938): Bot 看板整页入口, 一眼看得到, 不再藏在总览与铃铛里。 */
export function BotBoardItem({ active }: { active: boolean }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip="Bot 看板">
        <a href={link("overview", "bots")} aria-current={active ? "page" : undefined}>
          <Bot />
          <span>Bot 看板</span>
        </a>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function InboxItem() {
  const [open, setOpen] = useState(false);
  const mails = useInbox();
  const total = mails.reduce((s, m) => s + m.n, 0);
  const readAll = () => mails.forEach((m) => chats.markRead(m.channel));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <SidebarMenuItem data-fly-anchor="inbox">
          <SidebarMenuButton tooltip={total ? `收件箱 ${total}` : "收件箱"} isActive={open} onClick={() => setOpen(!open)} aria-expanded={open}>
            <Inbox />
            <span>收件箱</span>
          </SidebarMenuButton>
          {total > 0 && <UnreadBadge n={total} />}
        </SidebarMenuItem>
      </PopoverAnchor>
      <PopoverContent side="right" align="start" sideOffset={FLY_OFFSET} className={FLY_CLASS} onInteractOutside={keepOn("inbox")}>
        <FlyHead
          title={`收件箱 · ${mails.length}`}
          action={
            mails.length > 0 && (
              <Button size="xs" variant="ghost" onClick={readAll}>
                <CheckCheck />
                全部已读
              </Button>
            )
          }
        />
        {mails.length ? (
          <KitRowGroup>
            {mails.map((m) => (
              <KitRow
                key={m.channel}
                title={m.title}
                sub={`${m.where} · ${m.preview}`}
                lines={1}
                media={<KitAvatar face={{ kind: "chat", channel: m.channel, photo: m.photo }} name={m.title} size="sm" />}
                value={`${capped(m.n)} · ${shortTime(m.ts)}`}
                onOpen={() => {
                  pageAlert.open(m.channel);
                  setOpen(false);
                }}
                reveal="hover"
                actions={
                  <Button size="icon-sm" variant="ghost" aria-label="标为已读" title="标为已读" onClick={() => chats.markRead(m.channel)}>
                    <CheckCheck />
                  </Button>
                }
              />
            ))}
          </KitRowGroup>
        ) : (
          <KitQuiet icon={<CheckCheck />} tone="success" hint="有人 @ 你, 或你接入的 Agent 回话时会出现在这里">
            收件箱是空的
          </KitQuiet>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function UnreadBadge({ n }: { n: number }) {
  return (
    <span
      aria-label={`${n} 条提醒`}
      className="pointer-events-none absolute top-2 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] leading-none font-medium text-brand-foreground tabular-nums group-data-[collapsible=icon]:top-0.5 group-data-[collapsible=icon]:right-0.5 group-data-[collapsible=icon]:h-2 group-data-[collapsible=icon]:min-w-2 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:text-[0px]"
    >
      {capped(n)}
    </span>
  );
}


type Working = { channel: string; entry: PresenceEntry };
type WithTalk = ReturnType<typeof useAgentTalk>[0];

// 各群此刻在工作的 Agent 一行一个 (#773): 侧栏左下角与 进行中 弹层共用, 与输入框左上胶囊同一份行 (#1064);
// 在读名单按群懒加载, 弹层打开时才读; 名单里还没它的行进那个群
function WorkRows({ items, withTalk, done }: { items: Working[]; withTalk: WithTalk; done: () => void }) {
  useChats();
  useCtxSnap();
  const rows = items.flatMap(({ channel, entry }) => {
    const meta = chats.meta(channel);
    return railRows(channel, [entry], ctx.chatBots(channel), cardsOf(chats.thread(channel)?.items), false).map((r) => ({ ...r, ...(meta ? { where: titleOf(meta) } : {}) }));
  });
  return <AgentRailList items={withTalk(rows, (r) => () => nav("chat", r.channel))} onPicked={done} />;
}

// 侧栏左下角头像行上方的全局进度 (#773, 切点 ui.shell.work.global 的 core): 各群此刻在工作的 Agent, 头像都转光环;
// 点开与输入框左上胶囊同一个弹层 (#1064): 行带进度卡与此刻进度, 点一行开和它的窗口, 在读名单里还没它时进那个群; 没有不画
const WORK_FACES = 2;
export function AgentWorkItem() {
  const all = useWorkingAgents();
  const [open, setOpen] = useState(false);
  const [withTalk, talkDialog] = useAgentTalk();
  if (!all.length) return talkDialog;
  const label = `${all.length} 个 Agent 工作中`;
  return (
    <SidebarMenu data-point={POINT_WORK_GLOBAL}>
      <SidebarMenuItem>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <SidebarMenuButton tooltip={label} aria-label={label} className="h-10 gap-2.5 pl-2.5" data-agent-work="">
              <span className="flex shrink-0 items-center gap-2.5">
                {all.slice(0, WORK_FACES).map(({ channel, entry }) => (
                  <KitOrbit key={`${channel}:${entry.id}`} running>
                    <AgentFace channel={channel} sourceId={entry.id} name={entry.name} size="sm" />
                  </KitOrbit>
                ))}
              </span>
              <span className="min-w-0 truncate text-xs group-data-[collapsible=icon]:hidden">{label}</span>
            </SidebarMenuButton>
          </PopoverTrigger>
          <PopoverContent side="right" align="end" sideOffset={12} className="w-96 p-1" data-agent-work-pop="">
            {open && <WorkRows items={all} withTalk={withTalk} done={() => setOpen(false)} />}
          </PopoverContent>
        </Popover>
      </SidebarMenuItem>
      {talkDialog}
    </SidebarMenu>
  );
}
