import { connectProgress, CONNECT_RETRY, CONNECT_ROTATE_RETRY, CONNECT_ROTATING, connectRetryOf, AGENT_FAMILY_LABEL, AGENT_KINDS, CLOUD_MODE_TAB, CLOUD_MODES, CONNECT_WORKSPACE_DEFAULT, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, PATH_CHAT_WORKSPACE, AGENT_NAME_TAKEN, connectNoteIsLimit, connectNoteOf, connectWorkspaceOf, offersWorkspace, CONNECT_TARGET_GATEWAY, CONNECT_TARGET_GO, CONNECT_JOIN, CONNECT_JOINING, connectTargetName, CONNECT_TARGET_MANAGE, CLOUD_AGENT_PLUGIN, connectTargetPath, connectTargetSections, CONNECT_TARGET_NONE, CONNECT_TARGET_PICK, connectTargetDefault, connectTargetsOf, connectTargetStatus, type ConnectTarget, workspaceIssueError, type ChatWorkspace, type ConnectWorkspace as WorkspaceState, agentBaseName, agentNameError, agentNameTaken, connectPollBody, roomAgentNames, connectTokenBody, defaultAgentName, type AgentFeatured, type AgentJoinedFrame, type AgentKind, type AgentProduct, type CloudMode, type CloudProduct, type ConnectValues, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, Cloud, MessageSquare, Search, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { api, ApiError, fill } from "../../../core/auth";
import { chats } from "../../../core/chats";
import { caAccounts, caGateways, caRotateProxy, caWorkspace } from "../../../core/cloud-agent";
import { openTarget } from "../../../core/nav";
import { ConnectLive, ConnectProgress, StatusAvatar, connectQuota, quotaKeyOf } from "./ConnectLive";
import { useAccountQuotas, type QuotaKey } from "../../cloudagent/quotaQueue";
import { ctx, useChatBots, useFeatured } from "../../../core/ctx";
import { link } from "../../../core/link";
import { oneTime } from "../../../core/onboard-cache";
import { KitAvatar, KitChips, KitLoading, KitNotice, KitOverlay, KitQuiet, KitRow, KitRowGroup, KitSegment, KitTabs } from "../../kit";
import { KitCopy } from "../../kit/feedback";
import { CONNECT_AGENT } from "../agent-kinds";
import { ConnectSettings, ConnectWorkspace } from "./ConnectSettings";
import { FAMILIES, MAKE, POLL_HINT, POLL_TASK, PRODUCT_PICK, credOf, kindOf, kindOfSlot, productBrand, productOfSlot, productTags, slotOf, unused, type Cred, type Family, type Slot } from "./connect-model";

export type ConnectStart = { family: Family; mode?: CloudMode; product?: AgentProduct; task?: string };
const TAG_PX = 18;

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
  return { slot, ref: r.grant.id, line: r.delivered ? "" : r.prompt, copied: !!r.delivered, ...(r.delivered && r.grant.target ? { target: r.grant.target, grant: r.grant } : {}) };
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
  // 换 IP 自己失败的原话 (#654 盲审): 另记一份, 送达失败的原话与换 IP 按钮都留着, 能再试
  const [rotateErr, setRotateErr] = useState("");
  const [joined, setJoined] = useState("");
  const [joinedAt, setJoinedAt] = useState<number | undefined>(undefined);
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
  // 只有接入成功的占名 (#661)
  const room = roomAgentNames({ bots: bots?.filter((b) => b.joined), agents: chats.meta(channel)?.agents });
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
    setRotateErr("");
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
        if (credOf(Object.values(live.current.creds), j.ref)) (setJoined(j.name), setJoinedAt(Date.now()));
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
    setRotateErr("");
    try {
      await caRotateProxy(t.gateway, t.accountId);
      make(slot);
    } catch (e) {
      setRotateErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRotating(false);
    }
  };
  // 切点 ui.connect.rotate-retry (#651 #654 盲审): 失败后只有底部主按钮一个重试入口, 网关没送到是换 IP 再接入, 别的是重试接入
  const retry = !!slot && !cred ? connectRetryOf(err, target?.target) : null;
  // 切点 ui.connect.progress (#653): 选了网关账号时颁发与送达也画成进度, 送不到停在第 2 步, 原话与换 IP 自己失败的原话在那一步下面
  const rotateNote = rotateErr && <span className="text-[11px] text-sem-danger" data-connect-rotate-err="">换 IP 没成: {rotateErr}</span>;
  const staged = !!target && !!slot && !cred && (busy === slot || retry === "rotate");
  const line = staged ? (
    <ConnectProgress steps={connectProgress({ issuing: busy === slot, ...(retry === "rotate" ? { err } : {}) })} action={rotateNote || undefined} col />
  ) : (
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
      {cred?.copied && !cred.target && (
        <div className="flex items-center justify-center gap-3 py-6 text-sm text-muted-foreground" role="status" data-connect-wait="">
          <Spin size="md" />
          正在等待接入
        </div>
      )}
    </>
  );

  const liveGrant = cred?.copied ? cred.grant : undefined;
  const primary = joined ? (
    <Button onClick={close}>完成</Button>
  ) : retry === "rotate" ? (
    <Button disabled={rotating} onClick={() => void rotateRetry()} data-connect-rotate="">
      {rotating ? <Spin size="sm" /> : null}
      {rotating ? CONNECT_ROTATING : CONNECT_ROTATE_RETRY}
    </Button>
  ) : !cred && busy !== slot ? (
    // 有网关账号可选时按钮叫 接入 (#654 盲审: 不随选没选账号换名), 失败后叫 重试接入
    <Button disabled={!ready} onClick={() => slot && make(slot)} data-connect-make={retry ?? ""}>
      {retry ? CONNECT_RETRY : tlist.length ? CONNECT_JOIN : MAKE}
    </Button>
  ) : undefined;

  const pick = (
    <section className="flex flex-col gap-2">
      <p className="text-sm font-medium">{PRODUCT_PICK}</p>
      {featured ? (
        <KitChips label={PRODUCT_PICK} wrap options={tagsOf(family, featured)} value={product} onChange={(p) => p && setPicked((m) => ({ ...m, [family]: p }))} />
      ) : (
        <div className="flex h-8 items-center" data-connect-featured="loading">
          <Spin size="md" variant="ring" />
        </div>
      )}
    </section>
  );

  // 选中产品后紧跟的一句 (#630): Hark 只在自己对话里派活是选它前最该知道的限制, 画成提示条; 选了账号后只是一行说明 (#654 盲审); 其他用户触发是一行说明
  const note = connectNoteOf(kind, product ?? undefined, !!target);
  const noteLine =
    note &&
    (!connectNoteIsLimit(kind, product ?? undefined) || !!target) &&
    (connectNoteIsLimit(kind, product ?? undefined) && !target ? (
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
  const targetRow = kind === "cloud-user" ? <TargetPick list={tlist} value={tval} disabled={locked} loading={targets === null} reveal={err} onGo={(t) => { onClose(); openTarget({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, ...(t ? { path: connectTargetPath(t.target) } : {}) }); }} onChange={(v) => edit(() => (setTpick(v), setErr("")))} /> : undefined;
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
    <div className="flex flex-col gap-4 pt-1" data-connect-pane="cloud">
      {canPoll && <KitSegment label="云 Agent 怎么干活" value={mode} onChange={setMode} options={CLOUD_MODES.map((m) => ({ value: m, label: CLOUD_MODE_TAB[m] }))} />}
      {kind !== "cloud-user" && <p className="text-sm text-muted-foreground">{AGENT_KINDS[kind].line}</p>}
      {pick}
      {form}
    </div>
  );

  const local = (
    <div className="flex flex-col gap-4 pt-1" data-connect-pane="local">
      {pick}
      {form}
    </div>
  );

  return (
    <KitOverlay open onClose={close} title={joined && !liveGrant ? "接入成功" : joined ? `${joined} 已接入` : CONNECT_AGENT} size={liveGrant ? "full" : "lg"} xOnly focusBody footer={primary} bodyClass={liveGrant ? "min-h-0 flex-1" : "gap-5 max-h-[calc(90vh-7rem)] overflow-y-auto"}>
      <div className="flex min-h-0 flex-1 flex-col gap-5" data-agent-connect={joined ? "done" : liveGrant ? "live" : family}>
        {liveGrant ? (
          // 切点 ui.connect.live (#647 #653): 已自动接入就只留接入进度与内嵌对话, Agent 登录后也留着 (第 5 步打勾), 底部给 完成
          <ConnectLive grant={liveGrant} pick={target} {...(joinedAt ? { joinedAt } : {})} onOpen={(path) => { onClose(); openTarget({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path }); }} />
        ) : joined ? (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-base" role="status" data-connect-done="">
              <CircleCheck className="size-12 text-success" />
              {joined} 已接入
            </div>
            <div />
          </>
        ) : (
          <KitTabs value={family} onChange={(id) => setFamily(id as Family)} items={FAMILIES.map((f) => ({ id: f, title: AGENT_FAMILY_LABEL[f], content: f === "cloud" ? cloud : local }))} />
        )}
      </div>
    </KitOverlay>
  );
}

type GatewayAgents = { id: string; name: string; agents: { id: string; name: string; accountId?: string; status?: string; accountName?: string; accountEmail?: string; groupName?: string }[] };

/** 主人已接入的网关里的云 Agent (#640); 读完前为 null, 读不到当作没有。额度不在这里读, 由 TargetPick 按账号取 (#653)。 */
function useCloudTargets(): ConnectTarget[] | null {
  const [list, setList] = useState<ConnectTarget[] | null>(null);
  useEffect(() => {
    let on = true;
    void (async () => {
      const gws = await caGateways().catch(() => []);
      if (!on) return;
      if (!gws.length) {
        setList([]);
        return;
      }
      const loaded = new Map<string, GatewayAgents>();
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
        if (on) setList(connectTargetsOf([...loaded.values()]));
      }));
    })();
    return () => {
      on = false;
    };
  }, []);
  return list;
}

const quotaKey = (t: ConnectTarget): QuotaKey | undefined => quotaKeyOf(t.target);

/** 选中行滚回列表可见处 (不被吸顶的分组标题压住), 再让外层弹窗把它滚进眼前。 */
function revealRow(box: HTMLElement) {
  const row = box.querySelector<HTMLElement>("[data-connect-target-on]");
  if (!row) return;
  const head = row.closest("[data-connect-target-group]")?.querySelector("p")?.offsetHeight ?? 0;
  const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  if (top - head < box.scrollTop) box.scrollTop = top - head;
  else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight;
  // 分组标题也一起露出来, 看得出是哪个网关哪一组
  row.style.scrollMarginTop = `${head}px`;
  row.scrollIntoView({ block: "nearest" });
}

/** 列表上下还有没露出的行: 下面有就渐隐下沿, 上面有就画一条分隔线 (#654 盲审: 只露几行时看得出能滚)。 */
function useScrollEdges(dep: unknown): [RefObject<HTMLDivElement | null>, { up: boolean; down: boolean }, () => void] {
  const box = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ up: false, down: false });
  const measure = () => {
    const el = box.current;
    if (!el) return;
    const up = el.scrollTop > 1;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setEdge((e) => (e.up === up && e.down === down ? e : { up, down }));
  };
  useEffect(measure, [dep]); // eslint-disable-line react-hooks/exhaustive-deps
  return [box, edge, measure];
}

/** 接哪个账号 (#640 #653): 一列账号行 (头像, 名称, 邮箱 · 状态, 额度徽标), 分组标题一行小字, 选中行高亮打勾; 账号多时顶部搜索; reveal 变成非空 (接入失败) 时把选中行滚回可见。 */
function TargetPick({ list, value, disabled, loading, reveal, onGo, onChange }: { list: ConnectTarget[]; value: string; disabled: boolean; loading: boolean; reveal?: string; onGo: (t?: ConnectTarget) => void; onChange: (v: string) => void }) {
  const [query, setQuery] = useState("");
  const keys = [...new Map(list.flatMap((t) => (t.target.accountId ? [[`${t.gateway}/${t.target.accountId}`, { gw: t.gateway, id: t.target.accountId }] as const] : []))).values()];
  const selected = list.find((t) => t.value === value);
  const quotas = useAccountQuotas(keys, selected && quotaKey(selected));
  const [box, edge, measure] = useScrollEdges(`${loading}/${list.length}/${query}`);
  useEffect(() => {
    if (!reveal) return;
    // 等接入进度先滚到眼前 (同一轮的 effect) 再滚选中行
    const id = requestAnimationFrame(() => box.current && revealRow(box.current));
    return () => cancelAnimationFrame(id);
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading) return <div data-connect-target="loading"><KitLoading rows={3} /></div>;
  if (!list.length) return (
    <div data-connect-target="none">
      <KitQuiet icon={<Cloud />} action={<Button type="button" size="sm" variant="outline" onClick={() => onGo()}>{CONNECT_TARGET_GO}</Button>}>{CONNECT_TARGET_NONE}</KitQuiet>
    </div>
  );
  const needle = query.trim().toLowerCase();
  const shown = list.filter((t) => !needle || [t.label, t.gatewayName, t.accountName, t.accountEmail, t.target.accountId].some((v) => v?.toLowerCase().includes(needle)));
  const gws = [...new Set(shown.map((t) => t.gateway))];
  const many = gws.length > 1 || new Set(list.map((t) => t.gateway)).size > 1;
  return (
    <section className="flex flex-col gap-2" data-connect-target="">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm font-medium">{CONNECT_TARGET_PICK}</p>
        {selected && (
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onGo(selected)} data-connect-target-open="">
            {CONNECT_TARGET_MANAGE}
          </Button>
        )}
      </div>
      {list.length > 5 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`搜索 ${list.length} 个账号`} aria-label="搜索账号" className="h-8 pl-8" />
        </div>
      )}
      <div ref={box} onScroll={measure} className={`-mx-2 max-h-[min(24rem,34vh)] overflow-y-auto border-t px-2 ${edge.up ? "border-border" : "border-transparent"} ${edge.down ? "mask-b-from-75%" : ""}`} data-connect-target-list="" data-scroll-more={edge.down ? "down" : edge.up ? "up" : "none"}>
        {gws.map((g) => {
          const items = shown.filter((t) => t.gateway === g);
          return connectTargetSections(items).map((sec) => (
            <div key={`${g}:${sec.name || "_"}`} className="flex flex-col" data-connect-target-group={sec.name}>
              {(many || sec.name) && (
                <p className="sticky top-0 z-10 bg-background px-2 pb-1 pt-2 text-xs text-muted-foreground">
                  {[many ? `${CONNECT_TARGET_GATEWAY} · ${items[0]!.gatewayName}` : "", sec.name].filter(Boolean).join(" · ")} <span className="tabular-nums">{sec.items.length}</span>
                </p>
              )}
              <KitRowGroup inset={false}>
                {sec.items.map((t) => {
                  const on = t.value === value;
                  const q = connectQuota(quotaKey(t), quotas);
                  return (
                    <KitRow
                      key={t.value}
                      title={t.label}
                      sub={[t.accountEmail || t.accountName, t.status === "working" || t.status === "busy" || t.status === "unread" ? connectTargetStatus(t.status) : ""].filter(Boolean).join(" · ") || undefined}
                      value={q.value}
                      badges={q.badge ? [q.badge] : undefined}
                      active={on}
                      dim={disabled && !on}
                      arrow={false}
                      media={<StatusAvatar accountId={t.target.accountId ?? t.value} status={t.status} />}
                      actions={<CircleCheck aria-hidden className={`size-4 ${on ? "text-primary" : "invisible"}`} />}
                      onOpen={() => !disabled && onChange(t.value)}
                      attrs={{ "data-connect-target-row": t.value, "data-connect-quota": q.chip.state, ...(on ? { "data-connect-target-on": "" } : {}) }}
                    />
                  );
                })}
              </KitRowGroup>
            </div>
          ));
        })}
        {!shown.length && <KitQuiet>没有匹配的账号。</KitQuiet>}
      </div>
    </section>
  );
}
