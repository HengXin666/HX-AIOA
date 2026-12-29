import { type AvatarShown, CLOUD_AGENT_PLUGIN, CTX_GRANT_FRAME, CTX_ID_PREFIX, type AgentJoinedFrame, type CtxGrantFrame, CONNECT_LIVE_OPEN, CONNECT_PROGRESS_TITLE, CONNECT_STEP_STATE_TEXT, cloudQuotaChip, connectProgress, connectProgressLine, connectProgressStatus, connectTargetPath, connectTargetStatus, navHref, type CloudAccount, type CloudAccountQuota, type CloudQuotaChip, type CloudRun, type ConnectStep, type ConnectTarget, type CtxGrant } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { Circle, CircleAlert, CircleCheck, ExternalLink, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink } from "../../../app/nav-link";
import { caAccounts, caMessages, caRotateProxy, caRuns, caWorkspace } from "../../../core/cloud-agent";
import { chats } from "../../../core/chats";
import { onPush } from "../../../core/push-sync";
import { KitError, KitLoading, KitRow, KitRowGroup, type KitBadge } from "../../kit";
import { AccountAvatar } from "../../cloudagent/Avatar";
import { Conversation } from "../../cloudagent/Conversation";
import { caEvents } from "../../cloudagent/liveSync";
import { useAccountQuotas, type QuotaKey } from "../../cloudagent/quotaQueue";
import { invalidateQuota } from "../../cloudagent/quotaBus";
import { useCloudStream } from "../../cloudagent/stream";
import type { LiveGrant } from "./connect-model";

// 接入进度 (#647 #653) 跟推送走 (#1169): 授权等 agent_joined / ctx_grant 帧, 账号忙闲与 Agent 回复等直连事件流; 事件流断着时没有推送源, 才这么久重读一次
const FALLBACK_MS = 30_000;
const TICK_MS = 1000;
const BUSY = new Set(["working", "busy"]);

export const quotaKeyOf = (t: { gateway: string; accountId?: string }): QuotaKey | undefined => (t.accountId ? { gw: t.gateway, id: t.accountId } : undefined);

/** 切点 ui.connect.quota (#653): 账号的剩余额度, 与云 Agent 插件同一算法 (协议 cloudQuotaChip); 有字时是行上的标签, 读中是行内骨架。没绑账号的 Agent 取不到额度。 */
export function connectQuota(key: QuotaKey | undefined, quotas: Record<string, CloudAccountQuota | null | undefined>): { chip: CloudQuotaChip; q: CloudAccountQuota | null | undefined; badge?: KitBadge; value?: ReactNode } {
  const q = key ? quotas[`${key.gw}/${key.id}`] : null;
  const chip = cloudQuotaChip(q);
  return chip.state === "loading" ? { chip, q, value: <KitLoading inline label={chip.text} /> } : { chip, q, badge: { text: chip.text, tone: chip.tone } };
}

/** 账号头像右下的状态点: 工作中蓝, 有未读黄, 空闲不画。 */
export function StatusAvatar({ accountId, gateway, shown, status, size = 32 }: { accountId: string; gateway?: string; shown?: AvatarShown; status?: string; size?: number }) {
  const dot = BUSY.has(status ?? "") ? "bg-sem-info" : status === "unread" ? "bg-sem-warning" : "";
  return (
    <span className="relative inline-flex shrink-0">
      <AccountAvatar accountId={accountId} gateway={gateway} shown={shown} size={size} />
      {dot && <span aria-label={connectTargetStatus(status)} className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background ${dot}`} />}
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, []);
  return now;
}

const STEP_ICON: Record<ConnectStep["state"], ReactNode> = {
  done: <CircleCheck className="size-4 text-sem-success" />,
  active: <Spin size="sm" />,
  failed: <CircleAlert className="size-4 text-sem-danger" />,
  pending: <Circle className="size-4 text-muted-foreground/50" />,
  revoked: <Undo2 className="size-4 text-muted-foreground" />,
};

/**
 * 切点 ui.connect.progress (#653, 同安卓 ConnectProgress): 接入进度横排五步, 每步 状态图标 + 名称 + 时间 + 判断依据; 头上一句正在等哪一步, 已等多久;
 * 失败的那一步下面给 action (换 IP 再接入)。表在协议 connectProgress, 两端同一份。
 */
export function ConnectProgress({ steps, since, action, col = false }: { steps: ConnectStep[]; since?: number; action?: ReactNode; col?: boolean }) {
  const now = useNow();
  const box = useRef<HTMLElement>(null);
  // 窄窗口 (接入前的表单) 竖排, 出现或失败时滚到眼前
  const failedNow = steps.some((s) => s.state === "failed");
  useEffect(() => {
    if (col) box.current?.scrollIntoView({ block: "nearest" });
  }, [col, failedNow]);
  const head = connectProgressLine(steps, now, since);
  const failed = steps.some((s) => s.state === "failed");
  return (
    <section ref={box} className="flex flex-col gap-2 rounded-xl bg-muted/40 px-3 py-2.5" data-connect-progress={failed ? "failed" : steps.every((s) => s.state === "done") ? "done" : "active"}>
      <p className="flex items-center gap-2 text-xs">
        <span className="font-medium">{CONNECT_PROGRESS_TITLE}</span>
        <span className={failed ? "text-sem-danger" : "text-muted-foreground"} role="status">{head}</span>
      </p>
      <ol className={col ? "flex flex-col gap-2" : "grid grid-cols-5 gap-3"}>
        {steps.map((s, i) => (
          <li key={s.id} className="flex min-w-0 flex-col gap-0.5" data-connect-step={s.id} data-state={s.state}>
            <span className="flex items-center gap-1.5 text-xs font-medium">
              {STEP_ICON[s.state]}
              <span className={`truncate ${s.state === "pending" ? "text-muted-foreground" : ""}`} title={s.title}>{i + 1}. {s.title}</span>
            </span>
            <span className="pl-5.5 text-[11px] tabular-nums text-muted-foreground">{CONNECT_STEP_STATE_TEXT[s.state]}{s.at ? ` · ${clock(s.at)}` : ""}</span>
            <span className={`line-clamp-2 pl-5.5 text-[11px] ${s.state === "failed" ? "text-sem-danger" : "text-muted-foreground"}`} title={s.basis}>{s.basis}</span>
            {s.state === "failed" && action && <span className="pl-5.5 pt-1">{action}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * 切点 ui.connect.live (#647 #653, 同安卓 ConnectLive): 自动接入后窗口加大; 上面接入进度 (授权的 opened / joined 跟推送帧, 账号忙闲与接入对话里 Agent 的消息跟直连事件流, #1169),
 * 下面就地嵌云 Agent 插件的对话组件 (历史, 实时消息, 输入框发消息), 不再跳去云 Agent 页; 只留一个次要小按钮去插件里看。
 */
export function ConnectLive({ grant, reload, pick, joinedAt }: { grant: LiveGrant; reload: () => Promise<LiveGrant | undefined>; pick?: ConnectTarget; joinedAt?: number }) {
  const target = grant.target;
  const [g, setG] = useState(grant);
  const [status, setStatus] = useState(pick?.status);
  const [replies, setReplies] = useState<number[]>([]);
  const [account, setAccount] = useState<CloudAccount | null | undefined>(undefined);
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [session, setSession] = useState(target.projectId ?? "");
  const key = quotaKeyOf(target);
  const quotas = useAccountQuotas(key ? [key] : [], key);
  const events = useMemo(caEvents, []);
  const replied = (at: number) => setReplies((r) => (r.includes(at) ? r : [...r, at]));
  const stream = useCloudStream(target.gateway, (e) => {
    // 账号忙闲与 Agent 回复直接从事件流认, 不再重读 (#1169)
    if (e.type === "busy" && e.accountId === target.accountId) setStatus((s) => (e.busy ? "working" : s === "unread" ? s : "idle"));
    if (e.type === "activity") {
      const a = e.items.find((x) => x.agentId === target.agentId && (!target.accountId || !x.accountId || x.accountId === target.accountId));
      if (a) setStatus((s) => (a.busy ? "working" : s === "unread" ? s : "idle"));
      return;
    }
    events.emit(e);
    if (e.type !== "message") return;
    void caRuns(target.gateway).then(setRuns, () => undefined);
    if (e.role === "assistant" && e.agentId === target.agentId && (!target.accountId || !e.accountId || e.accountId === target.accountId)) replied(e.createdAt ?? Date.now());
  });
  const loadAccount = () => {
    setAccount(undefined);
    void caAccounts(target.gateway).then((l) => setAccount(l.accounts.find((a) => a.id === target.accountId) ?? null), () => setAccount(null));
  };
  useEffect(loadAccount, [target.gateway, target.accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const poll = !grant.id.startsWith(CTX_ID_PREFIX);
  // 授权: 进窗口读一次; 外接令牌等服务端推的 agent_joined / ctx_grant 帧 (长连接重连后补读), 定时巡群读群资料 (群资料变了本机跟着变)
  useEffect(() => {
    let on = true;
    const read = () => void reload().then((y) => on && y && setG(y), () => undefined);
    read();
    const off = poll ? chats.changed.on(read) : onPush((f) => (f.t === "agent_joined" && (f as AgentJoinedFrame).ref === grant.id) || (f.t === CTX_GRANT_FRAME && (f as CtxGrantFrame).id === grant.id), read);
    return () => {
      on = false;
      off();
    };
  }, [grant.id, poll]); // eslint-disable-line react-hooks/exhaustive-deps
  // 账号忙闲与接入对话: 进窗口与事件流 (重新) 连上时读一次; 事件流断着时页面可见才慢读兜底
  const live = stream === "live";
  useEffect(() => {
    let on = true;
    const read = () => {
      void caWorkspace(target.gateway).then((w) => on && setStatus(w.agents.find((a) => a.id === target.agentId)?.status), () => undefined);
      void caMessages({ gateway: target.gateway, agentId: target.agentId, ...(target.accountId ? { accountId: target.accountId } : {}), ...(target.projectId ? { projectId: target.projectId } : {}) }, 30).then((m) => on && setReplies(m.filter((x) => x.role === "assistant").map((x) => x.createdAt)), () => undefined);
    };
    read();
    void caRuns(target.gateway).then((r) => on && setRuns(r), () => undefined);
    const id = live ? undefined : setInterval(() => document.visibilityState === "visible" && read(), FALLBACK_MS);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, [grant.id, target.gateway, target.agentId, target.accountId, target.projectId, live]);
  const steps = connectProgress({ grant: g, replies, ...(status ? { status } : {}), ...(joinedAt ? { joinedAt } : {}) });
  const quota = connectQuota(key, quotas);
  const label = account?.name || pick?.label || target.agentId;
  // 账号条 (#654 盲审): 内嵌对话不再画自己的页头 (会话下拉, 提醒铃, "连接中"), 状态只跟接入进度走, 跳转是行尾的次要按钮
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-connect-live="">
      <KitRowGroup inset={false}>
        <KitRow
          title={label}
          sub={[connectProgressStatus(steps), account?.email || pick?.accountEmail].filter(Boolean).join(" · ")}
          value={quota.value}
          badges={quota.badge ? [quota.badge] : undefined}
          arrow={false}
          media={<StatusAvatar accountId={target.accountId ?? target.agentId} gateway={target.gateway} status={status} />}
          actions={
            <Button asChild variant="ghost" size="sm" className="text-xs text-muted-foreground">
              <NavLink href={navHref({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path: connectTargetPath({ ...target, ...(session ? { projectId: session } : {}) }) })} newTab data-connect-live-open="">
                <ExternalLink className="size-3.5" />
                {CONNECT_LIVE_OPEN}
              </NavLink>
            </Button>
          }
          attrs={{ "data-connect-live-account": connectProgressStatus(steps), "data-connect-quota": quota.chip.state }}
        />
      </KitRowGroup>
      <ConnectProgress steps={steps} since={g.created} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60" data-connect-live-chat="">
        {account === undefined ? (
          <KitLoading rows={4} />
        ) : account === null ? (
          <KitError title="读不到这个账号" reason="云 Agent 里没有找到接入的账号" onRetry={loadAccount} />
        ) : (
          <Conversation
            headless
            gateway={target.gateway}
            account={account}
            quota={key ? quotas[`${key.gw}/${key.id}`] : null}
            runs={runs}
            events={events}
            stream={stream}
            session={session}
            onSession={setSession}
            onSent={() => (void caRuns(target.gateway).then(setRuns, () => undefined), invalidateQuota(target.gateway, target.accountId ?? ""))}
            onSettled={() => (void caRuns(target.gateway).then(setRuns, () => undefined), invalidateQuota(target.gateway, target.accountId ?? ""))}
            onRotate={async () => void (target.accountId && (await caRotateProxy(target.gateway, target.accountId)))}
          />
        )}
      </div>
    </div>
  );
}

/**
 * 切点 ui.chat.agent.chat (#661): 与一个接了网关账号的云 Agent 的直接对话, 内嵌云 Agent 插件的对话组件 (历史, 实时消息, 输入框), 不画它自己的页头;
 * 群里点 @ 的投递状态或侧栏的 Agent 成员时弹出, 与接入后的 ConnectLive 同一个组件。
 */
export function TargetChat({ target, onAccount, focusAt }: { target: NonNullable<CtxGrant["target"]>; onAccount?: (a: CloudAccount | null) => void; focusAt?: number }) {
  const [account, setAccount] = useState<CloudAccount | null | undefined>(undefined);
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [session, setSession] = useState(target.projectId ?? "");
  const key = quotaKeyOf(target);
  const quotas = useAccountQuotas(key ? [key] : [], key);
  const events = useMemo(caEvents, []);
  const reload = () => void caRuns(target.gateway).then(setRuns, () => undefined);
  const stream = useCloudStream(target.gateway, (e) => {
    if (e.type === "activity") return;
    events.emit(e);
    if (e.type === "message") reload();
  });
  const load = () => {
    setAccount(undefined);
    const got = (a: CloudAccount | null) => (setAccount(a), onAccount?.(a));
    void caAccounts(target.gateway).then((l) => got(l.accounts.find((a) => a.id === target.accountId) ?? null), () => got(null));
    reload();
  };
  useEffect(load, [target.gateway, target.accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (account === undefined) return <KitLoading rows={4} />;
  if (account === null) return <KitError title="读不到这个账号" reason="云 Agent 里没有找到接入的账号" onRetry={load} />;
  return (
    <Conversation
      headless
      focusAt={focusAt}
      gateway={target.gateway}
      account={account}
      quota={key ? quotas[`${key.gw}/${key.id}`] : null}
      runs={runs}
      events={events}
      stream={stream}
      session={session}
      onSession={setSession}
      onSent={() => (reload(), invalidateQuota(target.gateway, target.accountId ?? ""))}
      onSettled={() => (reload(), invalidateQuota(target.gateway, target.accountId ?? ""))}
      onRotate={async () => void (target.accountId && (await caRotateProxy(target.gateway, target.accountId)))}
    />
  );
}
