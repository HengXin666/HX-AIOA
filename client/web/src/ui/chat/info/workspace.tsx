import { WORKSPACE_UPDATE_FRAME, ckptHuman, type WorkspaceUpdateFrame, domainTarget, productName, type ChatMeta, type ChatWorkspace, type ManualPaste, type MappedAgent, type MappingHit, type MappingScope, type MappingStatus } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { FolderGit2, Pencil, RotateCcw, Unplug, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUser } from "../../../app/hooks";
import { ApiError, authChanged } from "../../../core/auth";
import { useCtxGrants } from "../../../core/ctx";
import { chatWorkspace, workspaceReset, workspaceRevoke } from "../../../core/hxoa";
import { onPush } from "../../../core/push-sync";
import { findProject, useProjects } from "../../../core/projects";
import { KIT_BADGE, KitAgentCard, KitBlock, KitConfirm, KitCopy, KitError, KitFacts, KitGroup, KitLoading, KitNotice, KitOverlay, KitQuiet, KitRow, KitRowGroup, kitToast, type KitCell } from "../../kit";
import { MappingEditor, MAPPING_TITLE } from "../../project/MappingRow";
import { ago } from "../agent-status";
import {
  actBlocked,
  addPending,
  bindTitle,
  canEditMapping,
  dispatchLine,
  dropPending,
  inheritLine,
  liveAgents,
  offlineNote,
  onlineState,
  outsideCount,
  outsideLine,
  ownerGoneNote,
  PENDING_LINE,
  PENDING_NOTE,
  planText,
  RESET_NOTE,
  REVOKE_NOTE,
  sessionText,
  settlePending,
  stateLabel,
  WORKSPACE_FALLBACK_MS,
  workspaceActs,
  workspaceView,
  type InfoWho,
  type PendingRevoke,
  type WorkspaceAct,
  type WorkspaceView,
} from "./model";

// 群信息 "工作区" 段 (#612 P5, 设计第 10 节): 切点 ui.group.workspace 与 ui.group.workspace.agent.actions 的 core: 实现; 可见性, 文案与动作权限是 model.ts 的纯函数
const seen = new Map<string, ChatWorkspace>();
// 每个群最后一次在线读到的状态 (按映射 id): hxoad 离线时照画这份, 整体变旧 (states.md: 断网保留旧内容)
const known = new Map<string, { map: string; status: MappingStatus }>();
const pendings = new Map<string, PendingRevoke[]>();
// 换账号就清, 不把上一个人看到的 Agent 与动作留给下一个人
authChanged.on(() => (seen.clear(), known.clear(), pendings.clear()));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
// 看不到了 (登录失效, 被移出群, 映射被删): 不再画旧的
const LOST = new Set([401, 403, 404]);

function remember(channel: string, w: ChatWorkspace) {
  seen.set(channel, w);
  if (w.mapping && w.status.online) known.set(channel, { map: w.mapping.id, status: w.status });
}

/** 这个群同一条映射最后一次在线的状态; 映射换了就不算。 */
export function lastKnown(channel: string, ws: ChatWorkspace | undefined): MappingStatus | undefined {
  const k = known.get(channel);
  return ws?.mapping && k?.map === ws.mapping.id ? k.status : undefined;
}

/** 群的工作区 (映射, 继承层, 状态); poll 时跟 workspace_update 帧与长连接重连重取, 兜底页面可见时慢取, 切回可见立刻取一次。 */
export function useChatWorkspace(channel: string, poll = false, off = false) {
  const [ws, setWs] = useState<ChatWorkspace | undefined>(() => seen.get(channel));
  const [err, setErr] = useState("");
  const load = useCallback(
    () =>
      chatWorkspace(channel).then(
        (w) => (remember(channel, w), setWs(w), setErr("")),
        (e) => {
          if (e instanceof ApiError && LOST.has(e.status)) (seen.delete(channel), known.delete(channel), setWs(undefined));
          setErr(errText(e));
        },
      ),
    [channel],
  );
  useEffect(() => {
    setWs(seen.get(channel));
    if (off) return;
    void load();
    if (!poll) return;
    const tick = () => document.visibilityState === "visible" && void load();
    const id = setInterval(tick, WORKSPACE_FALLBACK_MS);
    document.addEventListener("visibilitychange", tick);
    const unsub = onPush((f) => f.t === WORKSPACE_UPDATE_FRAME && !!seen.get(channel)?.mapping?.binds.some((b) => b.conn === (f as WorkspaceUpdateFrame).conn), tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      unsub();
    };
  }, [channel, poll, off, load]);
  return { ws, err, reload: load, last: lastKnown(channel, ws) };
}

/** 继承来源里的名字: 项目名或域名, 从本机的项目视图取。 */
function useSourceName(hit: MappingHit | null): string | undefined {
  const { view } = useProjects();
  if (!hit || hit.level === "room") return undefined;
  const s = hit.mapping.scope;
  if (s.kind === "project") return findProject(view, s.id)?.name;
  if (s.kind !== "domain") return undefined;
  const id = s.id.slice(domainTarget("").length);
  return view?.projects.flatMap((p) => p.domains).find((d) => d.id === id)?.name;
}

type Hit = Extract<ChatWorkspace, { status: unknown }>;

/** 顶部一块: 工作区名 (离线时用最后知道的), 在线, 继承来源, 能改的人在这里改映射; 离线与建映射的人离开时各一句。 */
function Head({ ws, view, agents, name, onEdit }: { ws: Hit; view: WorkspaceView; agents: readonly MappedAgent[]; name?: string; onEdit?: () => void }) {
  const working = agents.filter((a) => a.state === "working").length;
  const health = onlineState(view);
  const facts: KitCell[] = [
    { label: "Agent", value: agents.length },
    // 离线时是离线前在做的, 不上色
    { label: view.online ? "在做" : "离线前在做", value: working, tone: working && view.online ? "success" : "muted" },
    { label: view.stale ? "上次更新" : "检查于", value: ago(view.stale ?? ws.status.checkedAt) },
  ];
  const action = (
    <span className="flex items-center gap-1">
      <Badge variant="outline" dot={KIT_BADGE[health.tone]} data-ws-health={health.tone}>
        {health.text}
      </Badge>
      {onEdit && (
        <Button size="xs" variant="ghost" data-ws-map onClick={onEdit}>
          <Pencil />
          改映射
        </Button>
      )}
    </span>
  );
  return (
    <KitBlock title={view.name ?? "工作区"} icon={<FolderGit2 />} hint={inheritLine(ws.level, name)} action={action}>
      <div className="flex flex-col gap-2">
        <KitFacts items={facts} />
        {!view.online && <KitNotice tone="muted">{offlineNote(view.stale === undefined ? undefined : ago(view.stale))}</KitNotice>}
        {ws.ownerGone && <KitNotice tone="warning">{ownerGoneNote(ws.level, name)}</KitNotice>}
      </div>
    </KitBlock>
  );
}

const ACT_LABEL: Record<WorkspaceAct, string> = { reset: "重置会话", revoke: "吊销" };

/** 检查点一格: 协议 ckptHuman 翻成人话 (只有状态词的 start 不画), 后面是多久前; 不画图标, 状态只看卡片头的胶囊。 */
function ckptCell(c: NonNullable<MappedAgent["ckpt"]>): KitCell | null {
  const h = ckptHuman(c.phase, c.decision);
  if (!h) return null;
  const at = Date.parse(c.at);
  return {
    label: "检查点",
    value: (
      <>
        {h.label}: {h.text}
        {Number.isFinite(at) && <span className="text-muted-foreground"> · {ago(at)}</span>}
      </>
    ),
  };
}

/** 一张 Agent 卡: 一个状态标签 (离线时是离线前的, 去色); Hark 标 "在 Hark 对话里发需求, 它在那里回复"; 动作是中性小按钮 (红色只在确认键上, confirm.md 第 8 条)。 */
function AgentCard({ a, stale, acts, onAct }: { a: MappedAgent; stale: boolean; acts: WorkspaceAct[]; onAct: (act: WorkspaceAct) => void }) {
  const session = sessionText(a);
  const plan = planText(a);
  const line = dispatchLine(a);
  const facts: KitCell[] = [
    ...(line ? [{ label: "用法", value: line }] : []),
    ...(plan ? [{ label: "计划", value: plan }] : []),
    ...(a.ckpt ? [ckptCell(a.ckpt)].filter((x): x is KitCell => x !== null) : []),
    ...(a.branch ? [{ label: "分支", value: <span className="font-mono">{a.branch}</span> }] : []),
    ...(session ? [{ label: "会话", value: session, tone: a.session === "ready" ? ("default" as const) : ("warning" as const) }] : []),
    ...(a.last ? [{ label: "最后活动", value: ago(a.last) }] : []),
    ...(a.online === false ? [{ label: "连接", value: "3 分钟无请求", tone: "muted" as const }] : []),
  ];
  const actions = acts.map((act) => {
    const why = actBlocked(act, !stale);
    return (
      <Button key={act} size="xs" variant="ghost" data-ws-act={act} disabled={!!why} title={why ?? undefined} onClick={() => onAct(act)}>
        {act === "reset" ? <RotateCcw /> : <Unplug />}
        {ACT_LABEL[act]}
      </Button>
    );
  });
  return (
    <div className={stale ? "opacity-60" : undefined} data-ws-agent={a.tok} data-stale={stale || undefined}>
      <KitAgentCard
        title={a.name}
        state={stateLabel(a, stale)}
        facts={facts}
        actions={actions.length ? actions : undefined}
      />
    </div>
  );
}

/** 吊销时 hxoad 离线的一行: 只有名字与 "已吊销 · 代码权限待收回", 不计 Agent 数, 可关掉。 */
function PendingRows({ list, onClose }: { list: readonly PendingRevoke[]; onClose: (tok: string) => void }) {
  if (!list.length) return null;
  return (
    <KitRowGroup>
      {list.map((p) => (
        <KitRow
          key={p.tok}
          size="sm"
          lines={1}
          mark="ws-pending"
          title={p.name}
          sub={`${PENDING_LINE}, ${PENDING_NOTE}`}
          actions={
            <Button size="icon-xs" variant="ghost" aria-label={`关掉 ${p.name} 的提示`} title="关掉" onClick={() => onClose(p.tok)}>
              <X />
            </Button>
          }
        />
      ))}
    </KitRowGroup>
  );
}

type Ask = { act: WorkspaceAct; agent: MappedAgent } | null;

// Hark 这类只在自己对话里派活: 初始化提示里的 "这里" 指那个对话, 不是群
const pasteNote = (product: string) => `会话已重置。新开一个 ${product} 对话发这段; 文中的 "这里" 就是那个 ${product} 对话, 不是群`;

/** 子页 workspace: 顶部状态块 (含改映射), 每个 Agent 一张卡 (重置会话 / 吊销, 都先确认); 离线时保留上次的卡片并变旧。 */
export function WorkspacePage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const { ws, err, reload, last } = useChatWorkspace(ch, true);
  const me = useUser()?.id;
  const grants = useCtxGrants();
  const hit = ws?.mapping ? ws : null;
  const name = useSourceName(hit);
  const [ask, setAsk] = useState<Ask>(null);
  const [editing, setEditing] = useState(false);
  const [paste, setPaste] = useState<(ManualPaste & { name: string; product: string }) | null>(null);
  const [pending, setPending] = useState<PendingRevoke[]>(() => pendings.get(ch) ?? []);
  const room = useMemo<MappingScope>(() => ({ kind: "room", channel: ch }), [ch]);
  const keep = useCallback((list: PendingRevoke[]) => (pendings.set(ch, list), setPending(list)), [ch]);
  const status = hit?.status;
  useEffect(() => {
    if (!status) return;
    const left = settlePending(pendings.get(ch) ?? [], status);
    if (left.length !== (pendings.get(ch) ?? []).length) keep(left);
  }, [status, ch, keep]);
  if (!ws) return err ? <KitError reason={err} onRetry={() => void reload()} /> : <KitLoading />;
  const mine = new Set((grants ?? []).map((g) => g.id));
  const editable = canEditMapping(who);
  // 失败抛给 KitConfirm 留在框里显示原因 (confirm.md 第 7 条), 成功与失败都重取一次
  const run = async (a: NonNullable<Ask>) => {
    try {
      if (a.act === "revoke") {
        const r = await workspaceRevoke(ch, a.agent.tok);
        if (r.pending) keep(addPending(pending, { tok: a.agent.tok, name: a.agent.name, at: Date.now() }));
      } else {
        const r = await workspaceReset(ch, a.agent.tok);
        if (r.manual) setPaste({ ...r.manual, name: a.agent.name, product: productName("cloud-user", a.agent.product) || a.agent.name });
        else kitToast.success(`已重置 ${a.agent.name} 的会话`);
      }
    } finally {
      void reload();
    }
  };
  const view = hit ? workspaceView(hit.status, last, hit.mapping.binds) : null;
  const agents = view ? liveAgents(view, pending) : [];
  const outside = outsideLine(outsideCount(agents));
  const live = new Set(agents.map((a) => a.tok));
  // 多个绑定 (#700): 每个工作区一组, 组头写名字与接入, 各自在线; 一个时照旧一组 "连着的 Agent"
  const groups = view && view.groups.length > 1 ? view.groups.map((g) => ({ ...g, agents: g.agents.filter((a) => live.has(a.tok)) })) : null;
  const card = (a: MappedAgent, stale: boolean) => <AgentCard key={a.tok} a={a} stale={stale} acts={workspaceActs(a, me, hit!.mapping.owner, mine)} onAct={(act) => setAsk({ act, agent: a })} />;
  const empty = (online: boolean) => <p className="py-1 text-xs text-muted-foreground">{online ? "还没有 Agent 连到这个工作区, 在群里接入云 Agent 时勾 \"同时接入工作区\"" : "连上后显示"}</p>;
  return (
    <div className="flex flex-col gap-4" data-workspace={hit ? hit.level : "none"}>
      {hit && view ? (
        <Head ws={hit} view={view} agents={agents} name={name} onEdit={editable ? () => setEditing(true) : undefined} />
      ) : (
        <KitQuiet
          icon={<FolderGit2 />}
          hint="映射后群里能看到谁在这个工作区里做什么"
          action={
            editable ? (
              <Button size="sm" data-ws-map onClick={() => setEditing(true)}>
                建映射
              </Button>
            ) : undefined
          }
        >
          这个群还没有映射工作区
        </KitQuiet>
      )}
      {hit && view && groups && outside && <p className="-mb-2 text-xs text-muted-foreground">{outside}</p>}
      {hit &&
        view &&
        groups?.map((g, i) => {
          const on = view.online && g.bind.online;
          return (
            <KitGroup key={`${g.bind.conn}/${g.bind.ws}`} title={bindTitle(g.bind)} icon={<FolderGit2 />} badge={{ text: on ? "在线" : "离线", tone: on ? "success" : "muted" }} count={g.agents.length}>
              {g.bind.note && <p className="-mt-1 text-xs text-muted-foreground" data-ws-bind-note>{g.bind.note}</p>}
              {g.agents.length ? g.agents.map((a) => card(a, !on)) : empty(on)}
              {i === groups.length - 1 && <PendingRows list={pending} onClose={(tok) => keep(dropPending(pending, tok))} />}
            </KitGroup>
          );
        })}
      {hit && view && !groups && (
        <KitGroup title="连着的 Agent" count={agents.length}>
          {outside && <p className="-mt-1 text-xs text-muted-foreground">{outside}</p>}
          {agents.length ? agents.map((a) => card(a, !view.online)) : empty(view.online)}
          <PendingRows list={pending} onClose={(tok) => keep(dropPending(pending, tok))} />
        </KitGroup>
      )}
      {editable && <MappingEditor scope={room} title={`本群的${MAPPING_TITLE}`} current={view?.name} open={editing} onClose={() => setEditing(false)} onChanged={() => void reload()} />}
      <KitConfirm
        open={ask?.act === "reset"}
        onOpenChange={(o) => !o && setAsk(null)}
        title={`重置 ${ask?.agent.name ?? ""} 的会话?`}
        description={RESET_NOTE}
        action="重置"
        onConfirm={() => (ask ? run(ask) : undefined)}
      />
      <KitConfirm
        open={ask?.act === "revoke"}
        onOpenChange={(o) => !o && setAsk(null)}
        title={`吊销 ${ask?.agent.name ?? ""}?`}
        description={REVOKE_NOTE}
        action="吊销"
        danger
        onConfirm={() => (ask ? run(ask) : undefined)}
      />
      <KitOverlay
        open={!!paste}
        onClose={() => setPaste(null)}
        title={`${paste?.name ?? ""}: ${paste?.line ?? ""}`}
        description={paste ? pasteNote(paste.product) : undefined}
        footer={
          paste && (
            <Button type="button" onClick={() => setPaste(null)}>
              完成
            </Button>
          )
        }
      >
        {/* 正文是中文段落: 不用等宽字体, 否则半角标点加空格看着像全角 */}
        {paste && <KitCopy field multiline mono={false} value={paste.text} maxHeight={320} />}
      </KitOverlay>
    </div>
  );
}
