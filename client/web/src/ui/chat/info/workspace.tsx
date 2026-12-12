import { domainTarget, type ChatMeta, type ChatWorkspace, type ManualPaste, type MappedAgent, type MappingHit, type MappingScope } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { FolderGit2, RotateCcw, Unplug, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUser } from "../../../app/hooks";
import { ApiError, authChanged } from "../../../core/auth";
import { useCtxGrants } from "../../../core/ctx";
import { chatWorkspace, workspaceReset, workspaceRevoke } from "../../../core/hxoa";
import { findProject, useProjects } from "../../../core/projects";
import { KitAgentCard, KitBlock, KitConfirm, KitCopy, KitError, KitFacts, KitGroup, KitLoading, KitNotice, KitOverlay, KitQuiet, kitToast, type KitCell } from "../../kit";
import { MappingRow } from "../../project/MappingRow";
import { ago } from "../agent-status";
import {
  addPending,
  canEditMapping,
  inheritLine,
  OWNER_GONE_NOTE,
  PENDING_NOTE,
  RESET_NOTE,
  REVOKE_NOTE,
  sessionText,
  stateLabel,
  WORKSPACE_POLL_MS,
  workspaceActs,
  type InfoWho,
  type PendingRevoke,
  type WorkspaceAct,
} from "./model";

// 群信息 "工作区" 段 (#612 P5, 设计第 10 节): 切点 ui.group.workspace 与 ui.group.workspace.agent.actions 的 core: 实现; 可见性, 文案与动作权限是 model.ts 的纯函数
const seen = new Map<string, ChatWorkspace>();
const pendings = new Map<string, PendingRevoke[]>();
// 换账号就清, 不把上一个人看到的 Agent 与动作留给下一个人
authChanged.on(() => (seen.clear(), pendings.clear()));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
// 看不到了 (登录失效, 被移出群, 映射被删): 不再画旧的
const LOST = new Set([401, 403, 404]);

/** 群的工作区 (映射, 继承层, 状态); poll 时页面可见才每约 8 秒重取, 切回可见立刻取一次。 */
export function useChatWorkspace(channel: string, poll = false, off = false) {
  const [ws, setWs] = useState<ChatWorkspace | undefined>(() => seen.get(channel));
  const [err, setErr] = useState("");
  const load = useCallback(
    () =>
      chatWorkspace(channel).then(
        (w) => (seen.set(channel, w), setWs(w), setErr("")),
        (e) => {
          if (e instanceof ApiError && LOST.has(e.status)) (seen.delete(channel), setWs(undefined));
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
    const id = setInterval(tick, WORKSPACE_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [channel, poll, off, load]);
  return { ws, err, reload: load };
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

function Head({ ws, name }: { ws: Extract<ChatWorkspace, { status: unknown }>; name?: string }) {
  const s = ws.status;
  const working = s.agents.filter((a) => a.state === "working").length;
  const facts: KitCell[] = [
    { label: "Agent", value: s.agents.length },
    { label: "在做", value: working, tone: working ? "success" : "muted" },
    { label: "检查于", value: ago(s.checkedAt) },
  ];
  const badge = (
    <Badge variant="outline" dot={s.online ? "success" : "muted"}>
      {s.online ? "在线" : "离线"}
    </Badge>
  );
  return (
    <KitBlock title={s.wsName ?? "工作区"} icon={<FolderGit2 />} hint={inheritLine(ws.level, name)} action={badge}>
      <div className="flex flex-col gap-2">
        <KitFacts items={facts} />
        {!s.online && <KitNotice tone="muted">连不上这台 hxoa (hxoad 没开或工作区没了), 下面的 Agent 列表暂停更新</KitNotice>}
        {ws.ownerGone && <KitNotice tone="warning">{OWNER_GONE_NOTE}</KitNotice>}
      </div>
    </KitBlock>
  );
}

const ACT_LABEL: Record<WorkspaceAct, string> = { reset: "重置会话", revoke: "吊销" };

function AgentCard({ a, i, acts, onAct }: { a: MappedAgent; i: number; acts: WorkspaceAct[]; onAct: (act: WorkspaceAct) => void }) {
  const session = sessionText(a);
  const facts: KitCell[] = [
    ...(a.branch ? [{ label: "分支", value: <span className="font-mono">{a.branch}</span> }] : []),
    ...(session ? [{ label: "会话", value: session, tone: a.session === "ready" ? ("default" as const) : ("warning" as const) }] : []),
    ...(a.last ? [{ label: "最后活动", value: ago(a.last) }] : []),
  ];
  const actions = acts.map((act) => (
    <Button key={act} size="xs" variant="ghost" className={act === "revoke" ? "text-destructive" : undefined} data-ws-act={act} onClick={() => onAct(act)}>
      {act === "reset" ? <RotateCcw /> : <Unplug />}
      {ACT_LABEL[act]}
    </Button>
  ));
  const at = a.ckpt ? Date.parse(a.ckpt.at) : NaN;
  return (
    <KitAgentCard
      title={a.name}
      state={stateLabel(a)}
      fresh={a.online === false ? { text: "3 分钟无请求", tone: "muted" } : undefined}
      series={i}
      plan={a.planTotal ? { i: a.planStep ?? 0, n: a.planTotal, step: (a.planStep ?? 0) >= a.planTotal ? "计划做完" : "" } : undefined}
      ckpt={a.ckpt ? { label: a.ckpt.phase, text: a.ckpt.decision, note: a.ckpt.result, end: Number.isFinite(at) ? ago(at) : undefined } : undefined}
      facts={facts}
      actions={actions.length ? actions : undefined}
    />
  );
}

type Ask = { act: WorkspaceAct; agent: MappedAgent } | null;

/** 子页 workspace: 顶部状态块, 群主与管理员的映射行, 每个 Agent 一张卡 (常显 重置会话 / 吊销, 都先确认)。 */
export function WorkspacePage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  const ch = meta.channel;
  const { ws, err, reload } = useChatWorkspace(ch, true);
  const me = useUser()?.id;
  const grants = useCtxGrants();
  const hit = ws?.mapping ? ws : null;
  const name = useSourceName(hit);
  const [ask, setAsk] = useState<Ask>(null);
  const [paste, setPaste] = useState<(ManualPaste & { name: string }) | null>(null);
  const [pending, setPending] = useState<PendingRevoke[]>(() => pendings.get(ch) ?? []);
  const room = useMemo<MappingScope>(() => ({ kind: "room", channel: ch }), [ch]);
  const keep = (list: PendingRevoke[]) => (pendings.set(ch, list), setPending(list));
  if (!ws) return err ? <KitError reason={err} onRetry={() => void reload()} /> : <KitLoading />;
  const mine = new Set((grants ?? []).map((g) => g.id));
  const run = async (a: NonNullable<Ask>) => {
    try {
      if (a.act === "revoke") {
        const r = await workspaceRevoke(ch, a.agent.tok);
        if (r.pending) keep(addPending(pending, { tok: a.agent.tok, name: a.agent.name }));
      } else {
        const r = await workspaceReset(ch, a.agent.tok);
        if (r.manual) setPaste({ ...r.manual, name: a.agent.name });
      }
    } catch (e) {
      kitToast.error(errText(e));
    }
    await reload();
  };
  const dismiss = (tok: string) => (
    <Button size="icon-xs" variant="ghost" aria-label="知道了" onClick={() => keep(pending.filter((p) => p.tok !== tok))}>
      <X />
    </Button>
  );
  return (
    <div className="flex flex-col gap-4" data-workspace={hit ? hit.level : "none"}>
      {pending.map((p) => (
        <KitNotice key={p.tok} tone="warning" action={dismiss(p.tok)}>
          {p.name} 已吊销, {PENDING_NOTE}
        </KitNotice>
      ))}
      {hit ? <Head ws={hit} name={name} /> : <KitQuiet icon={<FolderGit2 />} hint="映射后群里能看到谁在这个工作区里做什么">这个群还没有映射工作区</KitQuiet>}
      {canEditMapping(who) && <MappingRow scope={room} title="本群映射" editable onChanged={() => void reload()} />}
      {hit && (
        <KitGroup title="连着的 Agent" count={hit.status.agents.length}>
          {hit.status.agents.length ? (
            hit.status.agents.map((a, i) => <AgentCard key={a.tok} a={a} i={i} acts={workspaceActs(a, me, hit.mapping.owner, mine)} onAct={(act) => setAsk({ act, agent: a })} />)
          ) : (
            <p className="py-1 text-xs text-muted-foreground">{hit.status.online ? "还没有 Agent 连到这个工作区, 在群里接入云 Agent 时勾 \"同时接入工作区\"" : "连上后显示"}</p>
          )}
        </KitGroup>
      )}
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
      <KitOverlay open={!!paste} onClose={() => setPaste(null)} title={`${paste?.name ?? ""}: ${paste?.line ?? ""}`} description="它只在自己的对话里派活, 由你把这段发过去" action={{ label: "好了", onClick: () => setPaste(null) }}>
        {paste && <KitCopy field multiline value={paste.text} maxHeight={320} label="复制" />}
      </KitOverlay>
    </div>
  );
}
