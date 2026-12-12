import { AGENT_FAMILY_LABEL, AGENT_KINDS, CLOUD_MODE_TAB, CLOUD_MODES, CONNECT_WORKSPACE_DEFAULT, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, PATH_CHAT_WORKSPACE, AGENT_NAME_TAKEN, connectNoteIsLimit, connectNoteOf, connectWorkspaceOf, offersWorkspace, CONNECT_TARGET_GATEWAY, CONNECT_TARGET_GO, CONNECT_TARGET_NONE, CONNECT_TARGET_PICK, connectTargetDefault, connectTargetsOf, connectTargetStatus, type ConnectTarget, workspaceIssueError, type ChatWorkspace, type ConnectWorkspace as WorkspaceState, agentBaseName, agentNameError, agentNameTaken, connectPollBody, roomAgentNames, connectTokenBody, defaultAgentName, type AgentFeatured, type AgentJoinedFrame, type AgentKind, type AgentProduct, type CloudMode, type CloudProduct, type ConnectValues, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Textarea } from "@hx/ui/ui/textarea";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, MessageSquare, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, fill } from "../../../core/auth";
import { chats } from "../../../core/chats";
import { caGateways, caQuota, caWorkspace } from "../../../core/cloud-agent";
import { ctx, useChatBots, useFeatured } from "../../../core/ctx";
import { link } from "../../../core/link";
import { oneTime } from "../../../core/onboard-cache";
import { KitAvatar, KitChips, KitNotice, KitOverlay, KitSegment, KitTabs } from "../../kit";
import { KitCopy } from "../../kit/feedback";
import { CONNECT_AGENT } from "../agent-kinds";
import { ConnectSettings, ConnectWorkspace } from "./ConnectSettings";
import { FAMILIES, MAKE, POLL_HINT, POLL_TASK, PRODUCT_PICK, credOf, kindOf, kindOfSlot, productBrand, productOfSlot, productTags, slotOf, unused, type Cred, type Family, type Slot } from "./connect-model";
import { targetQuota } from "../info/model";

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
  return { slot, ref: r.grant.id, line: r.prompt, copied: false };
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
  const name = slot ? (names[slot] ?? defaultAgentName(agentBaseName(kind, product ?? undefined), room)) : "";
  const inRoom = [...room.filter((n) => !agentNameTaken(n, issued)), ...rejected];
  const opts = values[kind] ?? {};
  // 接哪个账号 (#640): 只给用户触发; 没手动选时按同名默认
  const tlist = kind === "cloud-user" ? (targets ?? []) : [];
  const tval = tpick ?? connectTargetDefault(tlist, name);
  const target = tlist.find((t) => t.value === tval);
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
    setNames((m) => ({ ...m, [s]: name.trim() }));
    issue(channel, s, { name, task, values: opts, workspace: withWs, ...(target ? { target } : {}) }).then(
      (c) => {
        setIssued((l) => [...l, name.trim()]);
        if (live.current.slot === s) setCreds((m) => ({ ...m, [s]: c }));
        else void drop(channel, c).catch(() => undefined);
      },
      (e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        const wsErr = withWs && e instanceof ApiError ? workspaceIssueError(e.status) : null;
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

  const line = (
    <>
      {cred ? (
        <KitCopy field value={cred.line} multiline label="复制" onCopied={copied} data-connect-line="" />
      ) : busy === slot && slot ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spin size="sm" />
          正在生成
        </div>
      ) : (
        <div className="flex justify-end">
          <Button disabled={!ready} onClick={() => slot && make(slot)} data-connect-make="">
            {MAKE}
          </Button>
        </div>
      )}
      {err && <KitNotice tone="danger">{err}</KitNotice>}
      {cred?.copied && (
        <div className="flex items-center justify-center gap-3 py-6 text-sm text-muted-foreground" role="status" data-connect-wait="">
          <Spin size="md" />
          正在等待接入
        </div>
      )}
    </>
  );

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
  // 接哪个账号 (#640) 与同时接入工作区都紧贴名称下面, 高级设置一律在它们下面 (#630)
  const targetRow = kind === "cloud-user" && targets !== null ? <TargetPick list={tlist} value={tval} disabled={locked} onGo={() => { onClose(); location.hash = "#/plugins/hengxin666.cloud-agent"; }} onChange={(v) => edit(() => (setTpick(v), setErr("")))} /> : undefined;
  const wsRow = offered && ws ? <ConnectWorkspace state={ws} on={wsOn} disabled={locked} onChange={(v) => edit(() => (setWsOn(v), setErr("")))} /> : undefined;
  const form = slot && (
    <>
      {noteLine}
      <ConnectSettings kind={kind} product={product ?? undefined} workspace={withWs} afterName={<>{targetRow}{wsRow}</>} name={name} taken={inRoom} values={opts} disabled={locked} onName={(v) => edit(() => setNames((m) => ({ ...m, [slot]: v })))} onValues={(v) => edit(() => setValues((m) => ({ ...m, [kind]: v })))} />
      {kind === "cloud-poll" && (
        <Field label={POLL_TASK}>
          <Textarea rows={3} value={task} disabled={locked} onChange={(e) => edit(() => setTask(e.target.value))} placeholder={POLL_HINT} data-connect-task="" />
        </Field>
      )}
      {line}
    </>
  );

  const cloud = (
    <div className="flex flex-col gap-4" data-connect-pane="cloud">
      {canPoll && <KitSegment label="云 Agent 怎么干活" value={mode} onChange={setMode} options={CLOUD_MODES.map((m) => ({ value: m, label: CLOUD_MODE_TAB[m] }))} />}
      <p className="text-sm text-muted-foreground">{AGENT_KINDS[kind].line}</p>
      {pick}
      {form}
    </div>
  );

  const local = (
    <div className="flex flex-col gap-4" data-connect-pane="local">
      {pick}
      {form}
    </div>
  );

  return (
    <KitOverlay open onClose={close} title={joined ? "接入成功" : CONNECT_AGENT} xOnly focusBody bodyClass="gap-5">
      <div className="flex flex-1 flex-col gap-5" data-agent-connect={joined ? "done" : family}>
        {joined ? (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-base" role="status" data-connect-done="">
              <CircleCheck className="size-12 text-success" />
              {joined} 已接入
            </div>
            <div className="flex justify-end">
              <Button onClick={close}>完成</Button>
            </div>
          </>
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
    void (async () => {
      const gws = await caGateways().catch(() => []);
      const all = await Promise.all(gws.map(async (g) => {
        const [ws, quota] = await Promise.all([caWorkspace(g.id).catch(() => null), caQuota(g.id).catch(() => null)]);
        const agents = (ws?.agents ?? []).map((a) => ({ ...a, quota: targetQuota(quota?.accounts ?? [], a.accountId) }));
        return { id: g.id, name: g.name, agents };
      }));
      if (on) setList(connectTargetsOf(all));
    })();
    return () => {
      on = false;
    };
  }, []);
  return list;
}

function TargetPick({ list, value, disabled, onGo, onChange }: { list: ConnectTarget[]; value: string; disabled: boolean; onGo: () => void; onChange: (v: string) => void }) {
  if (!list.length) return (
    <div className="flex items-center gap-2" data-connect-target="none">
      <p className="text-sm text-muted-foreground">{CONNECT_TARGET_NONE}</p>
      <Button type="button" size="sm" variant="link" onClick={onGo}>{CONNECT_TARGET_GO}</Button>
    </div>
  );
  const groups = [...new Set(list.map((t) => t.gateway))];
  return (
    <div className="flex flex-col gap-2" data-connect-target="">
      {groups.map((g) => (
        <div key={g} className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">{`${CONNECT_TARGET_GATEWAY} · ${list.find((t) => t.gateway === g)!.gatewayName}`}</p>
          <KitChips label={CONNECT_TARGET_PICK} wrap options={list.filter((t) => t.gateway === g).map((t) => ({ value: t.value, label: [t.label, connectTargetStatus(t.status), t.quota].filter(Boolean).join(" · "), disabled }))} value={value || null} onChange={(v) => v && onChange(v)} />
        </div>
      ))}
    </div>
  );
}
