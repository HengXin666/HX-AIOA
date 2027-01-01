import { AGENT_BOARD_TITLE, DM_PROJECT_NAME, POINT_AGENT_BOARD, POINT_WORK_GLOBAL, type TaskSnapshot } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@hx/ui/ui/sidebar";
import { Activity, AtSign, BellRing, CheckCheck, Inbox, ListChecks, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAttention, useChats, useFeed } from "../../app/hooks";
import { link } from "../../app/router";
import { totalOf } from "../../core/badge";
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
import { KitAvatar, KitQuiet, KitRow, KitRowGroup } from "../kit";
import { useNeedMe } from "../bell/use-need-me";
import { hxRegion } from "../../core/constants";
import { AgentBoardList, useAgentBoard, useBoardMenu, useGrantsWhen } from "./AgentBoard";

// 侧栏的右侧弹层 (#736): 需要我 / 进行中从侧栏右缘向右弹出, 只列真数据, 不改当前页; 点里面的一条才跳转
// 精简 (#2549): 全局入口只剩这两枚芯片: 收件箱 (提醒我的会话) 并进 需要我 弹层下半段, 左下角 Agent 状态并进 进行中 弹层
// 切点 (#578 P4 落地时按 id 包 withPoint): ui.shell.status (状态芯片), ui.shell.need (需要我弹层), ui.shell.running (进行中弹层, 含 ui.shell.work.global 的 Agent 状态段); 原 ui.shell.inbox 的 core 并进 ui.shell.need 下段 (#2549)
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
// "需要我" 只有这一个入口 (#2426): 总览的需要我数, 任务看板的等我确认都经它打开这里
const OPEN_NEED_ME = "aioa:need-me";
export const openNeedMe = () => window.dispatchEvent(new Event(OPEN_NEED_ME));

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

function Chip({ icon: Icon, label, n, tone, dot, open, on }: { icon: LucideIcon; label: string; n: number; tone: "destructive" | "success"; dot?: boolean; open: boolean; on: () => void }) {
  return (
    <PopoverAnchor asChild>
      <SidebarMenuItem className="w-auto">
        <SidebarMenuButton
          data-tall
          tooltip={`${label} ${n}`}
          aria-label={`${label} ${n}`}
          aria-expanded={open}
          isActive={open}
          onClick={on}
          className="h-7 w-auto gap-1 rounded-lg border border-sidebar-border px-1.5 text-xs group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:p-0!"
        >
          <Icon className="size-3.5! shrink-0" />
          <span className={`font-medium text-muted-foreground ${HIDE_IN_ICON}`}>{label}</span>
          <span className={`font-semibold tabular-nums text-foreground ${HIDE_IN_ICON}`}>{capped(n)}</span>
          {(dot ?? n > 0) && (
            <span className="flex group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-1 group-data-[collapsible=icon]:right-1">
              <LiveDot tone={tone} live={tone === "success"} />
            </span>
          )}
        </SidebarMenuButton>
      </SidebarMenuItem>
    </PopoverAnchor>
  );
}

/** 需要我 / 进行中 两枚芯片; 各自一个弹层, 从被点的芯片下方弹出, 左缘对齐芯片 (#2549); 收成图标栏时从芯片右侧弹出。 */
export function StatusPair() {
  const [fly, setFly] = useState<Fly>(null);
  const { state } = useSidebar();
  const side = state === "collapsed" ? "right" : "bottom";
  // 服务端 /need-me 那一份 (#2502), 与总览计数, 安卓底栏铃铛同源
  const need = useNeedMe();
  const running = useRunning();
  // 进行中 = 在跑的 Agent 任务 + 各群此刻在工作的 Agent (#773); Agent 那份就是弹层里的 Agent 状态 (#1490 并进来, #2549), 数字与弹层段头一致; 有 Agent 出错或超时时点变红
  const board = useAgentBoard();
  const abnormal = board.count.abnormal > 0;
  const runN = running.length + board.count.working;
  const toggle = (f: Exclude<Fly, null>) => setFly(fly === f ? null : f);
  const close = () => setFly(null);
  useEffect(() => {
    const on = () => setFly("need");
    window.addEventListener(OPEN_NEED_ME, on);
    return () => window.removeEventListener(OPEN_NEED_ME, on);
  }, []);
  const pop = (f: Exclude<Fly, null>, icon: LucideIcon, label: string, n: number, tone: "destructive" | "success", body: ReactNode, dot?: boolean) => (
    <Popover open={fly === f} onOpenChange={(o) => !o && close()}>
      <Chip icon={icon} label={label} n={n} tone={tone} open={fly === f} on={() => toggle(f)} {...(dot !== undefined ? { dot } : {})} />
      <PopoverContent side={side} align="start" sideOffset={side === "right" ? FLY_OFFSET : 6} className={FLY_CLASS} onInteractOutside={keepOn("status")} data-fly={f} {...hxRegion("popover")}>
        {fly === f && body}
      </PopoverContent>
    </Popover>
  );
  return (
    <SidebarMenu data-fly-anchor="status" className="flex-row flex-wrap gap-1 group-data-[collapsible=icon]:flex-col">
      {pop("need", BellRing, "需要我", need.length, "destructive", <NeedList items={need} done={close} />)}
      {pop("run", Activity, "进行中", runN, abnormal ? "destructive" : "success", <RunList tasks={running} done={close} />, runN > 0 || abnormal)}
    </SidebarMenu>
  );
}

// 需要我 (#270, #2502): 服务端 /need-me 定的几件 (等我回答的任务, 成员发的 need_me 事件) 加本机按已读补的 @我未读, 同安卓 rememberNeeds
function NeedList({ items, done }: { items: CollabItem[]; done: () => void }) {
  const snap = useFeed();
  const att = useAttention();
  const [answer, dialog] = useAnswer();
  const openEvent = (it: CollabItem) => {
    const hit = att.items.find((x) => x.ev.id === it.id);
    // 服务端列的关卡与提问 (go open, 本机没有对应事件) 不是事件, 不记已读
    if (it.go !== "open" || hit) seen.mark([...(hit?.ids ?? []), it.id]);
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
        {...(chat && it.channel ? { reveal: "hover" as const, actions: <ReadOne channel={it.channel} /> } : {})}
      />
    );
  };
  // 原侧栏 收件箱 (#736) 并到这里 (#2549): 提醒我的会话 (@我, 我接入的 Agent 回话) 排在要我处理的事下面; 已在上面成行的会话不再列第二遍
  const mails = useInbox();
  const atMe = items.flatMap((it) => (it.kind === "chat" && it.channel ? [it.channel] : []));
  const listed = new Set(atMe);
  const rest = mails.filter((m) => !listed.has(m.channel));
  // 全部已读常驻段头 (盲审 1): 只要还有未读提醒 (上段 @我 或下段会话), 去重后下段为空也在; 只标会话已读, 不碰要我批准的任务
  const unread = [...new Set([...atMe, ...mails.map((m) => m.channel)])];
  return (
    <>
      <FlyHead
        title={`需要我 · ${items.length}`}
        action={
          unread.length > 0 && (
            <Button size="xs" variant="ghost" data-need-read-all="" onClick={() => unread.forEach((ch) => chats.markRead(ch))}>
              <CheckCheck />
              全部已读
            </Button>
          )
        }
      />
      {items.length ? (
        <KitRowGroup>{items.map(row)}</KitRowGroup>
      ) : (
        <KitQuiet icon={<CheckCheck />} tone="success">
          没有等你回应的事
        </KitQuiet>
      )}
      {rest.length > 0 && <MailRows mails={rest} done={done} />}
      {dialog}
    </>
  );
}

// 会话行尾悬停出的 标为已读 (上段 @我 与下段会话同一个)
function ReadOne({ channel }: { channel: string }) {
  return (
    <Button size="icon-sm" variant="ghost" aria-label="标为已读" title="标为已读" data-read-one="" onClick={() => chats.markRead(channel)}>
      <CheckCheck />
    </Button>
  );
}

// 提醒我的会话 (原收件箱): 每行点进会话, 悬停可单独标为已读; 全部已读在弹层段头
function MailRows({ mails, done }: { mails: Mail[]; done: () => void }) {
  return (
    <section data-need-mail="">
      <FlyHead title={`提醒我的会话 · ${mails.length}`} />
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
              done();
            }}
            reveal="hover"
            actions={<ReadOne channel={m.channel} />}
          />
        ))}
      </KitRowGroup>
    </section>
  );
}

// 进行中 (#2549): 在跑的 Agent 任务在上, 下面是原左下角 Agent 状态 (#1490, 切点 ui.shell.work.global 的 core 挂到这里) 同一份分段;
// 默认只展开 工作中 / 异常, 待命与空闲合成 其他 Agent N 默认收起; 段头写数字口径 "进行中 · N (x 任务 · y Agent)"
function RunList({ tasks, done }: { tasks: TaskSnapshot[]; done: () => void }) {
  const snap = useFeed();
  const board = useAgentBoard();
  const menu = useBoardMenu(done);
  useGrantsWhen(true);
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
        title={`进行中 · ${tasks.length + board.count.working} (${tasks.length} 任务 · ${board.count.working} Agent)`}
        action={
          <Button asChild size="xs" variant="ghost" onClick={done}>
            <a href={link("agent")}>Agent 工作台</a>
          </Button>
        }
      />
      {tasks.length > 0 && (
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
      )}
      <section data-point={POINT_WORK_GLOBAL} data-point-board={POINT_AGENT_BOARD}>
        <FlyHead title={AGENT_BOARD_TITLE} />
        <AgentBoardList board={board} done={done} menu={menu} moving />
      </section>
      {menu.node}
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
      const n = totalOf(chats.badge(c.channel, nv)).alerts;
      if (n <= 0) continue;
      const key = projectKeyOf(view, c.channel);
      out.push({ channel: c.channel, title: titleOf(c), where: findProject(view, key)?.name ?? DM_PROJECT_NAME, preview: last ? (textOf(last).split("\n")[0] ?? "") : "", ts: last?.ts ?? c.updated, n, photo: c.avatar });
    }
    return out.sort((a, b) => b.ts - a.ts);
  }, [list, nv, view]);
}

/** 旧侧栏 收件箱 一行 (#736); 侧栏已并进 需要我 (#2549), 只留给 sidebar-sync 截图入口。 */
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
      <PopoverContent side="right" align="start" sideOffset={FLY_OFFSET} className={FLY_CLASS} onInteractOutside={keepOn("inbox")} {...hxRegion("popover")}>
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
