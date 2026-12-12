import { CONNECT_ROTATE_RETRY, CONNECT_ROTATING, connectCanRotate, AGENT_FAMILY_LABEL, AGENT_KINDS, CLOUD_MODE_TAB, CLOUD_MODES, CONNECT_WORKSPACE_DEFAULT, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, PATH_CHAT_WORKSPACE, AGENT_NAME_TAKEN, connectNoteIsLimit, connectNoteOf, connectWorkspaceOf, offersWorkspace, CONNECT_TARGET_GATEWAY, CONNECT_TARGET_GO, CONNECT_JOIN, CONNECT_JOINING, connectTargetName, CONNECT_TARGET_MANAGE, CLOUD_AGENT_PLUGIN, connectTargetPath, connectTargetSections, CONNECT_TARGET_NONE, CONNECT_TARGET_PICK, connectTargetDefault, connectTargetsOf, connectTargetStatus, type ConnectTarget, workspaceIssueError, type ChatWorkspace, type ConnectWorkspace as WorkspaceState, agentBaseName, agentNameError, agentNameTaken, connectPollBody, roomAgentNames, connectTokenBody, defaultAgentName, type AgentFeatured, type AgentJoinedFrame, type AgentKind, type AgentProduct, type CloudMode, type CloudProduct, type ConnectValues, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, MessageSquare, Search, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, fill } from "../../../core/auth";
import { chats } from "../../../core/chats";
import { caAccounts, caGateways, caQuota, caRotateProxy, caWorkspace } from "../../../core/cloud-agent";
import { openTarget } from "../../../core/nav";
import { ConnectLive } from "./ConnectLive";
import { ctx, useChatBots, useFeatured } from "../../../core/ctx";
import { link } from "../../../core/link";
import { oneTime } from "../../../core/onboard-cache";
import { KitAvatar, KitChips, KitLoading, KitNotice, KitOverlay, KitQuiet, KitRow, KitRowGroup, KitSegment, KitTabs } from "../../kit";
import { AccountAvatar } from "../../cloudagent/Avatar";
import { KitCopy } from "../../kit/feedback";
import { CONNECT_AGENT } from "../agent-kinds";
import { ConnectSettings, ConnectWorkspace } from "./ConnectSettings";
import { FAMILIES, MAKE, POLL_HINT, POLL_TASK, PRODUCT_PICK, credOf, kindOf, kindOfSlot, productBrand, productOfSlot, productTags, slotOf, unused, type Cred, type Family, type Slot } from "./connect-model";
import { targetQuota } from "../info/model";

export type ConnectStart = { family: Family; mode?: CloudMode; product?: AgentProduct; task?: string };
const TAG_PX = 18;
const QUOTA_PENDING = "额度待补";

type Ask = { name: string; task: string; values: ConnectValues; workspace: boolean; target?: ConnectTarget };
async function issue(channel: string, slot: Slot, { name, task, values, workspace, target }: Ask): Promise<Cred> {
  const kind = kindOfSlot(slot);
  const product = productOfSlot(slot);
  if (kind === "cloud-poll") {
    const r = await api<OnboardResult>(fill(PATH_CHAT_AGENTS, channel), { method: "POST", body: JSON.stringify(connectPollBody(channel, name, task, product as CloudProduct, values)) });
    oneTime.put(r.agent.sourceId, r);
    return { slot, ref: r.agent.keyId, line: r.prompt, copied: false };
  }
  const r = await ctx.issue(connectTokenBody(kind, channel, name, product, values, workspace, target?.target));
  // 服务端已经网关送到 (#645): 不给那一句话, 直接等接入
  return { slot, ref: r.grant.id, line: r.delivered ? "" : r.prompt, copied: !!r.delivered, ...(r.delivered && r.grant.target ? { target: r.grant.target } : {}) };
}

// 生成了却没复制的凭据, 关窗或换格时收回, 不留没人用的令牌或 Agent
const drop = (channel: string, c: Cred) => (kindOfSlot(c.slot) === "cloud-poll" ? api(fill(PATH_CHAT_AGENT, channel, c.ref), { method: "DELETE" }) : ctx.revoke(c.ref));

// 群的工作区映射 (#612 P8): 读不到 (没装 hxoa 插件, 无权) 按没有算; null 是还在读, 409 后重读也先回到 null
function useWorkspace(channel: string): [WorkspaceState | null, () => void] {
  const [ws, setWs] = useState<WorkspaceState | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setWs(null);
    api<ChatWorkspace>(fill(PATH_CHAT_WORKSPACE, channel)).then(
      (w) => live && setWs(connectWorkspaceOf(w)),
      () => live && setWs("none"),
    );
    return () => void (live = false);
  }, [channel, n]);
  return [ws, () => setN((x) => x + 1)];
}

const tagIcon = (p: AgentProduct, name: string): ReactNode => {
  const b = productBrand(p);
  return b ? <KitAvatar face={{ kind: "agent", brand: b }} name={name} size={TAG_PX} /> : <SquareTerminal className="size-4" />;
};
const tagsOf = (f: Family, featured: AgentFeatured): { value: AgentProduct; label: string; icon: ReactNode }[] => productTags(f, featured).map((t) => ({ ...t, icon: tagIcon(t.value, t.label) }));

/**
 * 会话输入卡 + 或群成员的 + → 接入 Agent (#534 #565 #571 #586, 主人: "接入的时候你也没有这个名称给我选择 ... 权限的话, 你就在更多或者高级设置里面展开嘛, 也是在这个弹窗里面"):
 * 顶部 云 Agent | 本地 Agent; 点产品后给名称 (预填产品名, 避开重名) 与默认收起的高级设置, 定时巡群再写每轮任务; 点 生成一句话 才颁发, 复制后等接入。start: 截图入口预选。
 */
export function AgentConnect({ channel, onClose, canPoll, start }: { channel: string; onClose: () => void; canPoll: boolean; start?: ConnectStart }) {
  const [family, setFamily] = useState<Family>(start?.family ?? "cloud");
  const [mode, setMode] = useState<CloudMode>(start?.mode ?? "user");
  // 两个 tab 各记各点的产品, 换 tab 回来还在
  const [picked, setPicked] = useState<Partial<Record<Family, AgentProduct>>>(start?.product ? { [start.family]: start.product } : {});
  const [task, setTask] = useState(start?.task ?? "");
  // 名称按格记 (没改过就是默认名), 高级设置按种类记
  const [names, setNames] = useState<Partial<Record<Slot, string>>>({});
  const [values, setValues] = useState<Partial<Record<AgentKind, ConnectValues>>>({});
  const [creds, setCreds] = useState<Partial<Record<Slot, Cred>>>({});
  const [busy, setBusy] = useState<Slot | null>(null);
  const [err, setErr] = useState("");
  const [rotating, setRotating] = useState(false);
  const [joined, setJoined] = useState("");
  // 这页颁发过的名字 (自己那把不算重名) 与服务端回过重名的名字
  const [issued, setIssued] = useState<string[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  // 同时接入工作区: 默认开, 只有用户触发的云 Agent 且群有映射时出这一行
  const [wsOn, setWsOn] = useState(CONNECT_WORKSPACE_DEFAULT);
  const targets = useCloudTargets();
  const [tpick, setTpick] = useState<string | null>(null);
  const [ws, reloadWs] = useWorkspace(channel);
  const bots = useChatBots(channel);
  const featured = useFeatured(channel);
  const kind = kindOf(family, canPoll ? mode : "user");
  const product = picked[family] ?? null;
  const slot = slotOf(kind, product);
  const cred = slot ? creds[slot] : undefined;
  // 名字只在本群判重名 (#586): 默认名避开群里所有 Agent, 我在别的群的令牌不算
  const room = roomAgentNames({ bots, agents: chats.meta(channel)?.agents });
  const typed = slot ? names[slot] : undefined;
  const base = slot ? (typed ?? defaultAgentName(agentBaseName(kind, product ?? undefined), room)) : "";
  const inRoom = [...room.filter((n) => !agentNameTaken(n, issued)), ...rejected];
  const opts = values[kind] ?? {};
  // 接哪个账号 (#640): 只给用户触发; 没手动选时按同名默认
  const tlist = kind === "cloud-user" ? (targets ?? []) : [];
  const tval = tpick ?? connectTargetDefault(tlist, base);
  const target = tlist.find((t) => t.value === tval);
  // 选了账号 (#645): 名称默认跟账号名, 主人改过就用他的
  const name = typed ?? (target ? connectTargetName(target, room) : base);
  const offered = offersWorkspace(kind, ws ?? "none");
  const withWs = offered && wsOn;
  const live = useRef({ creds, slot, pending: new Set<Slot>() });
  live.current.creds = creds;
  live.current.slot = slot;

  const make = (s: Slot) => {
    const { pending } = live.current;
    if (pending.has(s)) return;
    pending.add(s);
    setErr("");
    setBusy(s);
    // 默认名定下来, 颁发后自己那把令牌不再把它挤成 "Hark 2"
    const wasTyped = names[s] !== undefined;
    setNames((m) => ({ ...m, [s]: name.trim() }));
    issue(channel, s, { name, task, values: opts, workspace: withWs, ...(target ? { target } : {}) }).then(
      (c) => {
        setIssued((l) => [...l, name.trim()]);
        if (live.current.slot === s) setCreds((m) => ({ ...m, [s]: c }));
        else void drop(channel, c).catch(() => undefined);
      },
      (e: unknown) => {
        // 没成: 名称回到跟账号走 (#645)
        if (!wasTyped) setNames(({ [s]: _drop, ...m }) => m);
        const msg = e instanceof Error ? e.message : String(e);
        const wsErr = withWs && e instanceof ApiError ? workspaceIssueError(e.status, e.code, msg) : null;
        // 409 也可能是映射刚被删: 重读一次, 没了这一行就消失
        if (wsErr && e instanceof ApiError && e.status === 409) reloadWs();
        if (msg === AGENT_NAME_TAKEN) setRejected((l) => [...l, name.trim()]);
        else if (live.current.slot === s) setErr(wsErr ?? msg);
      },
    ).finally(() => {
      pending.delete(s);
      setBusy((b) => (b === s ? null : b));
    });
  };
  const forget = (s: Slot) => {
    const c = live.current.creds[s];
    if (!c || c.copied) return;
    void drop(channel, c).catch(() => undefined);
    setCreds((m) => ({ ...m, [s]: undefined }));
  };

  // 离开一格时收回没复制的那句
  useEffect(() => {
    if (!slot) return;
    return () => forget(slot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  useEffect(
    () =>
      link.frames.on((f) => {
        if (f.t !== "agent_joined") return;
        const j = f as unknown as AgentJoinedFrame;
        if (credOf(Object.values(live.current.creds), j.ref)) setJoined(j.name);
      }),
    [],
  );

  const close = () => {
    for (const c of unused(Object.values(live.current.creds))) void drop(channel, c).catch(() => undefined);
    onClose();
  };
  const copied = () => slot && setCreds((m) => (m[slot] ? { ...m, [slot]: { ...m[slot]!, copied: true } } : m));
  // 生成后再改名称, 设置或任务: 没复制的那句收回, 要重新生成
  const edit = (apply: () => void) => {
    if (cred?.copied) return;
    if (slot) forget(slot);
    apply();
  };
  const locked = !!cred?.copied || busy === slot;
  // 映射读到前用户触发先不能生成, 免得按没有映射发出去
  const ready = !!slot && !agentNameError(name, inRoom) && (kind !== "cloud-poll" || !!task.trim()) && (kind !== "cloud-user" || (ws !== null && targets !== null && (tlist.length === 0 || !!target)));

  const rotateRetry = async () => {
    const t = target?.target;
    if (!t?.accountId || !slot) return;
    setRotating(true);
    try {
      await caRotateProxy(t.gateway, t.accountId);
      make(slot);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRotating(false);
    }
  };
  const line = (
    <>
      {cred?.line ? (
        <KitCopy field value={cred.line} multiline label="复制" onCopied={copied} data-connect-line="" />
      ) : busy === slot && slot ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spin size="sm" />
          {target ? CONNECT_JOINING : "正在生成"}
        </div>
      ) : null}
      {err && <KitNotice tone="danger">{err}</KitNotice>}
      {/* 切点 ui.connect.rotate-retry (#651): 网关没送到时就地换这个账号的出口 IP, 换成就重新接入 */}
      {err && slot && connectCanRotate(err, target?.target) && (
        <Button size="sm" variant="outline" disabled={rotating} data-connect-rotate="" onClick={() => void rotateRetry()}>
          {rotating ? <Spin size="sm" /> : null}
          {rotating ? CONNECT_ROTATING : CONNECT_ROTATE_RETRY}
        </Button>
      )}
      {cred?.copied && !cred.target && (
        <div className="flex items-center justify-center gap-3 py-6 text-sm text-muted-foreground" role="status" data-connect-wait="">
          <Spin size="md" />
          正在等待接入
        </div>
      )}
    </>
  );

  const primary = joined ? (
    <Button onClick={close}>完成</Button>
  ) : !cred && busy !== slot ? (
    <Button disabled={!ready} onClick={() => slot && make(slot)} data-connect-make="">
      {target ? CONNECT_JOIN : MAKE}
    </Button>
  ) : undefined;

  const pick = (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">{PRODUCT_PICK}</p>
      {featured ? (
        <KitChips label={PRODUCT_PICK} wrap options={tagsOf(family, featured)} value={product} onChange={(p) => p && setPicked((m) => ({ ...m, [family]: p }))} />
      ) : (
        <div className="flex h-8 items-center" data-connect-featured="loading">
          <Spin size="md" variant="ring" />
        </div>
      )}
    </div>
  );

  // 选中产品后紧跟的一句 (#630): Hark 只在自己对话里派活是选它前最该知道的限制, 画成提示条; 其他用户触发是一行说明
  const note = connectNoteOf(kind, product ?? undefined, !!target);
  const noteLine =
    note &&
    (!connectNoteIsLimit(kind, product ?? undefined) || !!target) &&
    (connectNoteIsLimit(kind, product ?? undefined) ? (
      <div data-connect-note="limit">
        <KitNotice tone="primary" icon={<MessageSquare />}>
          {note}
        </KitNotice>
      </div>
    ) : (
      <p className="text-sm text-muted-foreground" data-connect-note="">
        {note}
      </p>
    ));
  // 切点 ui.connect.target-open (#647): 详情按钮直达云 Agent 里这个账号
  // 接哪个账号 (#640) 与同时接入工作区都紧贴名称下面, 高级设置一律在它们下面 (#630)
  const targetRow = kind === "cloud-user" ? <TargetPick list={tlist} value={tval} disabled={locked} loading={targets === null} onGo={(t) => { onClose(); openTarget({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, ...(t ? { path: connectTargetPath(t.target) } : {}) }); }} onChange={(v) => edit(() => (setTpick(v), setErr("")))} /> : undefined;
  const wsRow = offered && ws ? <ConnectWorkspace state={ws} on={wsOn} disabled={locked} onChange={(v) => edit(() => (setWsOn(v), setErr("")))} /> : undefined;
  const form = slot && (
    <>
      {noteLine}
      {targetRow}
      <ConnectSettings kind={kind} product={product ?? undefined} workspace={withWs} afterName={wsRow} name={name} taken={inRoom} values={opts} disabled={locked} onName={(v) => edit(() => setNames((m) => ({ ...m, [slot]: v })))} onValues={(v) => edit(() => setValues((m) => ({ ...m, [kind]: v })))} />
      {kind === "cloud-poll" && (
        <Field label={POLL_TASK}>
          <Textarea rows={3} value={task} disabled={locked} onChange={(e) => edit(() => setTask(e.target.value))} placeholder={POLL_HINT} data-connect-task="" />
        </Field>
      )}
      {line}
    </>
  );

  const cloud = (
    <div className="flex flex-col gap-2" data-connect-pane="cloud">
      {canPoll && <KitSegment label="云 Agent 怎么干活" value={mode} onChange={setMode} options={CLOUD_MODES.map((m) => ({ value: m, label: CLOUD_MODE_TAB[m] }))} />}
      {kind !== "cloud-user" && <p className="text-sm text-muted-foreground">{AGENT_KINDS[kind].line}</p>}
      {pick}
      {form}
    </div>
  );

  const local = (
    <div className="flex flex-col gap-2" data-connect-pane="local">
      {pick}
      {form}
    </div>
  );

  return (
    <KitOverlay open onClose={close} title={joined ? "接入成功" : CONNECT_AGENT} size="lg" xOnly focusBody footer={primary} bodyClass="gap-5 max-h-[calc(90vh-7rem)] overflow-y-auto">
      <div className="flex flex-1 flex-col gap-5" data-agent-connect={joined ? "done" : family}>
        {joined ? (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-base" role="status" data-connect-done="">
              <CircleCheck className="size-12 text-success" />
              {joined} 已接入
            </div>
            <div />
          </>
        ) : cred?.copied && cred.target ? (
          // 切点 ui.connect.live (#647): 已自动接入就只留接入对话, 产品, 模式与设置都收起
          <ConnectLive target={cred.target} pick={target} name={name} onOpen={(path) => { onClose(); openTarget({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path }); }} />
        ) : (
          <KitTabs value={family} onChange={(id) => setFamily(id as Family)} items={FAMILIES.map((f) => ({ id: f, title: AGENT_FAMILY_LABEL[f], content: f === "cloud" ? cloud : local }))} />
        )}
      </div>
    </KitOverlay>
  );
}

/** 主人已接入的网关里的云 Agent (#640); 读完前为 null, 读不到当作没有。 */
function useCloudTargets(): ConnectTarget[] | null {
  const [list, setList] = useState<ConnectTarget[] | null>(null);
  useEffect(() => {
    let on = true;
    const quotas = new Map<string, Parameters<typeof targetQuota>[0]>();
    const withQuota = (targets: ConnectTarget[]) => targets.map((t) => (quotas.has(t.gateway) ? { ...t, quota: targetQuota(quotas.get(t.gateway)!, t.target.accountId) } : t));
    const publish = (loaded: Map<string, { id: string; name: string; agents: { id: string; name: string; accountId?: string; status?: string; quota?: string; accountName?: string; accountEmail?: string; groupName?: string }[] }>) => {
      if (on) setList(withQuota(connectTargetsOf([...loaded.values()])));
    };
    void (async () => {
      const gws = await caGateways().catch(() => []);
      if (!on) return;
      if (!gws.length) {
        setList([]);
        return;
      }
      // 额度先单独发, 回来多少补多少, 不挡列表与确认
      for (const g of gws) {
        void caQuota(g.id).catch(() => null).then((quota) => {
          quotas.set(g.id, quota?.accounts ?? []);
          if (on) setList((prev) => prev?.map((t) => (t.gateway === g.id ? { ...t, quota: targetQuota(quotas.get(g.id)!, t.target.accountId) } : t)) ?? prev);
        });
      }
      const loaded = new Map<string, { id: string; name: string; agents: { id: string; name: string; accountId?: string; status?: string; quota?: string; accountName?: string; accountEmail?: string; groupName?: string }[] }>();
      await Promise.all(gws.map(async (g) => {
        const [ws, al] = await Promise.all([caWorkspace(g.id).catch(() => null), caAccounts(g.id).catch(() => null)]);
        if (!on) return;
        const accounts = new Map((ws?.accounts ?? []).map((a) => [a.id, a]));
        // 切点 ui.connect.target-group (#647): 分组照云 Agent 插件, 账号的 groupId 换成组名, 候选按插件里的分组顺序排
        const groupOf = new Map((al?.accounts ?? []).map((a) => [a.id, al!.groups.find((x) => x.id === a.groupId)?.name]));
        const order = (al?.groups ?? []).map((x) => x.name);
        const rank = (n?: string) => (n ? (order.includes(n) ? order.indexOf(n) : order.length) : order.length + 1);
        const agents = (ws?.agents ?? []).map((a) => {
          const account = a.accountId ? accounts.get(a.accountId) : undefined;
          const groupName = a.accountId ? groupOf.get(a.accountId) : undefined;
          return { ...a, ...(account?.name ? { accountName: account.name } : {}), ...(account?.handle ? { accountEmail: account.handle } : {}), ...(groupName ? { groupName } : {}) };
        }).sort((x, y) => rank(x.groupName) - rank(y.groupName));
        loaded.set(g.id, { id: g.id, name: g.name, agents });
        publish(loaded);
      }));
    })();
    return () => {
      on = false;
    };
  }, []);
  return list;
}

function TargetPick({ list, value, disabled, loading, onGo, onChange }: { list: ConnectTarget[]; value: string; disabled: boolean; loading: boolean; onGo: (t?: ConnectTarget) => void; onChange: (v: string) => void }) {
  const [query, setQuery] = useState("");
  if (loading) return <div data-connect-target="loading"><KitLoading rows={3} /></div>;
  if (!list.length) return (
    <div className="flex items-center gap-2" data-connect-target="none">
      <p className="text-sm text-muted-foreground">{CONNECT_TARGET_NONE}</p>
      <Button type="button" size="sm" variant="link" onClick={() => onGo()}>{CONNECT_TARGET_GO}</Button>
    </div>
  );
  const needle = query.trim().toLowerCase();
  const shown = list.filter((t) => !needle || [t.label, t.gatewayName, t.accountName, t.accountEmail, t.target.accountId].some((v) => v?.toLowerCase().includes(needle)));
  const groups = [...new Set(shown.map((t) => t.gateway))].map((g) => ({ gateway: g, name: shown.find((t) => t.gateway === g)!.gatewayName, items: shown.filter((t) => t.gateway === g) }));
  const selected = list.find((t) => t.value === value);
  const line = (t: ConnectTarget) => [connectTargetStatus(t.status), t.accountEmail || t.accountName].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-2" data-connect-target="">
      <p className="text-xs text-muted-foreground">{CONNECT_TARGET_PICK}</p>
      <div className="grid grid-cols-[minmax(0,1fr)_13.5rem] gap-3">
        <div className="flex min-h-0 flex-col gap-2">
          {list.length > 5 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`搜索 ${list.length} 个账号`} aria-label="搜索账号" className="h-8 pl-8" />
            </div>
          )}
          <div className="max-h-[28rem] overflow-y-auto rounded-lg border border-border/70 p-1" data-connect-target-list="">
            {groups.map((g) => (
              <section key={g.gateway} className="flex flex-col gap-1">
                <p className="sticky top-0 z-10 bg-card/95 px-2 py-1 text-xs text-muted-foreground backdrop-blur-sm">{CONNECT_TARGET_GATEWAY} · {g.name} <span className="tabular-nums">({g.items.length})</span></p>
                {connectTargetSections(g.items).map((sec) => (
                  <div key={sec.name || "_"} className="flex flex-col gap-0.5" data-connect-target-group={sec.name}>
                    {sec.name && <p className="px-2 pt-1 text-[11px] font-medium text-muted-foreground/80">{sec.name} <span className="tabular-nums">({sec.items.length})</span></p>}
                    <KitRowGroup inset={false}>
                      {sec.items.map((t) => (
                        <KitRow key={t.value} title={t.label} sub={line(t)} value={t.quota ?? QUOTA_PENDING} active={t.value === value} dim={disabled} arrow={false} size="sm" media={<AccountAvatar accountId={t.target.accountId ?? t.value} size={28} />} onOpen={() => !disabled && onChange(t.value)} attrs={{ "data-connect-target-row": t.value }} />
                      ))}
                    </KitRowGroup>
                  </div>
                ))}
              </section>
            ))}
            {!shown.length && <KitQuiet>没有匹配的账号。</KitQuiet>}
          </div>
        </div>
        <aside className="flex min-h-0 flex-col gap-2 rounded-xl border border-border/70 bg-muted/20 p-3" data-connect-target-detail="">
          {selected ? (
            <>
              <div className="flex items-center gap-2">
                <AccountAvatar accountId={selected.target.accountId ?? selected.value} size={40} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{selected.label}</p>
                  <p className="truncate text-xs text-muted-foreground">{selected.gatewayName}</p>
                </div>
              </div>
              <dl className="flex flex-col gap-1 text-xs">
                <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{selected.accountEmail ? "邮箱" : "账号"}</dt><dd className="truncate text-right">{selected.accountEmail || selected.accountName || "未提供"}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-muted-foreground">状态</dt><dd>{connectTargetStatus(selected.status)}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-muted-foreground">剩余</dt><dd className="text-right">{selected.quota ? selected.quota.replace(/^额度剩\s*/, "") : QUOTA_PENDING}</dd></div>
              </dl>
              <Button type="button" variant="outline" size="sm" className="h-auto justify-start text-left" onClick={() => onGo(selected)}>{CONNECT_TARGET_MANAGE}</Button>
            </>
          ) : (
            <KitQuiet>选一个账号查看详情。</KitQuiet>
          )}
        </aside>
      </div>
    </div>
  );
}
