import { keyKind, AGENT_KIND_CAPS, connectProgress, CONNECT_RETRY, CONNECT_ROTATE_RETRY, CONNECT_ROTATING, connectRetryOf, AGENT_FAMILY_LABEL, AGENT_KINDS, CLOUD_MODE_TAB, CLOUD_MODES, CONNECT_WORKSPACE_DEFAULT, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, PATH_CHAT_WORKSPACE, PATH_CTX_GRANTS, AGENT_NAME_TAKEN, connectNoteIsLimit, connectNoteOf, connectWorkspaceOf, connectWsDegraded, connectWsReportText, offersWorkspace, connectSendLabel, CONNECT_WAIT, CONNECT_WAIT_NOTE, connectJoinedText, CONNECT_JOINING, connectTargetName, CLOUD_AGENT_PLUGIN, connectTargetPath, connectTargetDefault, navHref, type ConnectTarget, workspaceIssueError, type ChatWorkspace, type ConnectWorkspace as WorkspaceState, agentBaseName, agentNameError, agentNameTaken, connectPollBody, roomAgentNames, connectTokenBody, defaultAgentName, connectGateway, connectRoute, connectTaskOf, connectViaDefault, pickTemplate as pickTpl, templatesFor, templateValues, CONNECT_VIA_COPY_NOTE, CONNECT_VIA_LABEL, CONNECT_VIA_TEXT, CONNECT_VIAS, type AgentFeatured, type AgentJoinedFrame, type AgentKind, type AgentMode, type AgentProduct, type CloudMode, type CloudProduct, type ConnectValues, type ConnectVia, type CtxGrant, type OnboardResult, connectPlaceOf, connectTopicValues, type ConnectPlace, type ConnectTopic } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Textarea } from "@hx/ui/ui/textarea";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, MessageSquare, SquareTerminal } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, fill } from "../../../core/auth";
import { chats } from "../../../core/chats";
import { caRotateProxy } from "../../../core/cloud-agent";
import { ConnectLive, ConnectProgress } from "./ConnectLive";
import { TargetPick, useCloudTargets } from "./ConnectTargets";
import { ctx, useChatBots, useFeatured, useTemplates } from "../../../core/ctx";
import { ConnectTemplates, TemplateSample } from "./ConnectTemplates";
import { link } from "../../../core/link";
import { oneTime } from "../../../core/onboard-cache";
import { KitAvatar, KitChips, KitNotice, KitOverlay, KitSegment, KitTabs } from "../../kit";
import { KitCopy } from "../../kit/feedback";
import { CONNECT_AGENT } from "../agent-kinds";
import { ConnectSettings, ConnectWorkspace, PushKey } from "./ConnectSettings";
import { PushBots } from "./PushBots";
import { useProjects } from "../../../core/projects";
import { FAMILIES, MAKE, PRODUCT_PICK, credOf, kindOf, kindOfSlot, pollLive, productBrand, productOfSlot, productTags, slotOf, tokenLive, unused, type Cred, type Family, type LiveGrant, type Slot } from "./connect-model";

export type ConnectStart = { family: Family; push?: boolean; mode?: CloudMode; product?: AgentProduct; task?: string; via?: ConnectVia; values?: ConnectValues; template?: string };
const TAG_PX = 18;
// 第三块 (#745): 消息推送, 与 云 Agent | 本地 Agent 并列
const PUSH_TAB = "push";
// 第四块 (#718): 本群的推送机器人
const BOTS_TAB = "bots";

type Ask = { name: string; task: string; values: ConnectValues; workspace: boolean; target?: ConnectTarget; place: ConnectPlace };
async function issue(channel: string, slot: Slot, { name, task, values, workspace, target, place }: Ask): Promise<Cred> {
  const kind = kindOfSlot(slot);
  const product = productOfSlot(slot);
  if (keyKind(kind)) {
    const r = await api<OnboardResult>(fill(PATH_CHAT_AGENTS, channel), { method: "POST", body: JSON.stringify(connectPollBody(channel, name, task, product as CloudProduct, values, target?.target)) });
    oneTime.put(r.agent.sourceId, r);
    // 服务端已经网关直送整段接入语 (#693): 同用户触发, 不给那一句话, 直接看进度
    const live = r.delivered ? pollLive(r.agent) : undefined;
    return { slot, ref: r.agent.keyId, line: live ? "" : r.prompt, copied: !!live, ...(live ? { target: live.target, grant: live } : {}) };
  }
  const r = await ctx.issue(connectTokenBody(kind, channel, name, product, values, workspace, target?.target, place));
  // 服务端已经网关送到 (#645): 不给那一句话, 直接等接入
  const live = r.delivered ? tokenLive(r.grant) : undefined;
  const ws = r.workspaceReport && connectWsDegraded(r.workspaceReport) ? connectWsReportText(r.workspaceReport) : undefined;
  return { slot, ref: r.grant.id, line: live ? "" : r.prompt, copied: !!live, ...(live ? { target: live.target, grant: live } : {}), ...(ws ? { ws } : {}) };
}

/** 接入进度重读 (#653 #693): 外接令牌读授权列表, 定时巡群读群资料里的这个 Agent (服务端改了会同步过来)。 */
const reloadLive = (channel: string, c: Cred) => async (): Promise<LiveGrant | undefined> => {
  if (kindOfSlot(c.slot) === "cloud-poll") {
    const a = chats.meta(channel)?.agents?.find((x) => x.keyId === c.ref);
    return a ? pollLive(a) : undefined;
  }
  const r = await api<{ grants: CtxGrant[] }>(PATH_CTX_GRANTS);
  const g = r.grants.find((x) => x.id === c.ref);
  return g ? tokenLive(g) : undefined;
};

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
export function AgentConnect({ channel, onClose, canPoll, start, topic }: { channel: string; onClose: () => void; canPoll: boolean; start?: ConnectStart; topic?: ConnectTopic }) {
  const [family, setFamily] = useState<Family>(start?.family ?? "cloud");
  const [push, setPush] = useState(!!start?.push);
  const [pane, setPane] = useState(PUSH_TAB);
  const [mode, setMode] = useState<CloudMode>(start?.mode ?? "user");
  // 两个 tab 各记各点的产品, 换 tab 回来还在
  const [picked, setPicked] = useState<Partial<Record<Family, AgentProduct>>>(start?.product ? { [start.family]: start.product } : {});
  const [task, setTask] = useState(start?.task ?? "");
  // 名称按格记 (没改过就是默认名), 高级设置按种类记
  const [names, setNames] = useState<Partial<Record<Slot, string>>>({});
  const [values, setValues] = useState<Partial<Record<AgentKind, ConnectValues>>>(start?.values ? { [kindOf(start.family, start.mode ?? "user")]: start.values } : {});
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
  const [targets, targetEdit] = useCloudTargets();
  const [tpick, setTpick] = useState<string | null>(null);
  // 怎么交给它 (#693): 没选过时有候选账号就直接发送, 否则复制
  const [via, setVia] = useState<ConnectVia | null>(start?.via ?? null);
  const [ws, reloadWs] = useWorkspace(channel);
  const bots = useChatBots(channel);
  const featured = useFeatured(channel);
  const templates = useTemplates(channel);
  // 选中的任务模板 (#705): 只认这种 Agent 能用的, 换种类后不适用就当没选; draft 是换成模板前自己写的
  const [tpl, setTpl] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const kind = kindOf(family, canPoll ? mode : "user");
  const roomTitle = chats.meta(channel)?.title ?? "";
  const product = picked[family] ?? null;
  const slot = slotOf(kind, product);
  const cred = slot ? creds[slot] : undefined;
  // 名字只在本群判重名 (#586): 默认名避开群里所有 Agent, 我在别的群的令牌不算
  // 只有接入成功的占名 (#661)
  const room = roomAgentNames({ bots: bots?.filter((b) => b.joined), agents: chats.meta(channel)?.agents });
  const typed = slot ? names[slot] : undefined;
  const base = slot ? (typed ?? defaultAgentName(agentBaseName(kind, product ?? undefined), room)) : "";
  const inRoom = [...room.filter((n) => !agentNameTaken(n, issued)), ...rejected];
  // 范围 (#723) 只列这个群所在的域, 项目与工作区; 从议题里打开时多 本议题 并默认选它 (#844)
  const { view } = useProjects();
  const place = useMemo<ConnectPlace>(() => ({ ...connectPlaceOf(view, channel), ...(topic ? { topic } : {}) }), [view, channel, topic]);
  const opts = values[kind] ?? connectTopicValues(place);
  // 接法表 (#693): 能直送的接法给接哪个账号; 任务框与模板只有定时巡群有 (#779), 本地与用户触发接入后在群里 @ 它派活
  const route = connectRoute(kind, opts.mode?.[0] as AgentMode | undefined);
  const direct = connectGateway(route);
  const taskField = connectTaskOf(route);
  const fits = taskField && templates.list ? templatesFor(templates.list, kind) : undefined;
  const tplNow = fits?.some((t) => t.id === tpl) ? tpl : null;
  const chosen = fits?.find((t) => t.id === tplNow);
  const all = direct ? (targets ?? []) : [];
  const viaNow = via ?? connectViaDefault(route, all.length);
  // 接哪个账号 (#640): 选了直接发送才有; 没手动选时按同名默认
  const tlist = viaNow === "send" ? all : [];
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
    issue(channel, s, { name, task, values: opts, workspace: withWs, place, ...(target ? { target } : {}) }).then(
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
  // 选模板 (协议 pickTemplate): 任务框填节奏与每轮原话, 自己写的存进 draft, 选回 自己写 换回; 按它切干活方式
  const pickTemplate = (id: string | null) =>
    edit(() => {
      const s = pickTpl({ id: tplNow, task, draft }, fits ?? [], id, kind, roomTitle);
      setTpl(s.id);
      setTask(s.task);
      setDraft(s.draft);
      const t = fits?.find((x) => x.id === s.id);
      if (t) setValues((m) => ({ ...m, [kind]: templateValues(t, kind, m[kind]) }));
    });
  // 截图入口预选模板: 模板读到后选一次
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !start?.template || !fits?.length || !slot) return;
    seeded.current = true;
    pickTemplate(start.template);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fits, slot]);
  // 映射读到前用户触发先不能生成, 免得按没有映射发出去
  const ready = !!slot && !agentNameError(name, inRoom) && (!taskField?.required || !!task.trim()) && (!AGENT_KIND_CAPS[kind].workspace || ws !== null) && (!direct || (targets !== null && (tlist.length === 0 || !!target)));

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
        <div className="flex flex-col items-center gap-1.5 py-6" role="status" data-connect-wait="listening">
          <span className="flex items-center gap-3 text-sm">
            <Spin size="md" />
            {CONNECT_WAIT}
          </span>
          <span className="text-xs text-muted-foreground">{CONNECT_WAIT_NOTE}</span>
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
    // 直接发送时按钮写明发到哪个产品的账号, 与复制路径的 生成一句话 区分; 失败后叫 重试接入
    <Button disabled={!ready} onClick={() => slot && make(slot)} data-connect-make={retry ?? ""}>
      {retry ? CONNECT_RETRY : tlist.length ? connectSendLabel(agentBaseName(kind, product ?? undefined)) : MAKE}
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

  // 选中产品后紧跟的一句 (#630): Hark 只在自己对话里派活是选它前最该知道的限制, 画成提示条; 其他用户触发是一行说明; 选了账号后的说明只跟着 直接发送
  const note = connectNoteOf(kind, product ?? undefined, !!target, opts.scope?.[0] === "topic" && !!place.topic);
  const limit = connectNoteIsLimit(kind, product ?? undefined);
  const noteLine =
    note && !target ? (
      limit ? (
        <div data-connect-note="limit">
          <KitNotice tone="primary" icon={<MessageSquare />}>
            {note}
          </KitNotice>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-connect-note="">
          {note}
        </p>
      )
    ) : undefined;
  const sendNote = note && target ? (
    <p className="text-sm text-muted-foreground" data-connect-note="send">
      {note}
    </p>
  ) : undefined;
  // 切点 ui.connect.target-open (#647): 详情按钮直达云 Agent 里这个账号
  // 接哪个账号 (#640) 与同时接入工作区都紧贴名称下面, 高级设置一律在它们下面 (#630)
  // 有候选时先选怎么交给它; 复制时不画账号列表, 没有网关时照旧给 "去接入网关"
  const viaRow = direct && all.length > 0 ? (
    <div className="flex flex-col gap-2" data-connect-via={viaNow}>
      <p className="text-sm font-medium">{CONNECT_VIA_LABEL}</p>
      <KitSegment label={CONNECT_VIA_LABEL} value={viaNow} onChange={(v) => edit(() => (setVia(v), setErr("")))} options={CONNECT_VIAS.map((v) => ({ value: v, label: CONNECT_VIA_TEXT[v] }))} />
      {viaNow === "copy" ? <p className="text-sm text-muted-foreground">{CONNECT_VIA_COPY_NOTE}</p> : sendNote}
    </div>
  ) : undefined;
  const targetRow = direct && (viaNow === "send" || targets === null || all.length === 0) ? <TargetPick fill list={tlist} value={tval} disabled={locked} edit={targetEdit} loading={targets === null} reveal={err} goHref={(t) => navHref({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, ...(t ? { path: connectTargetPath(t.target) } : {}) })} onChange={(v) => edit(() => (setTpick(v), setErr("")))} /> : undefined;
  const wsRow = offered && ws ? <ConnectWorkspace state={ws} on={wsOn} disabled={locked} report={cred?.ws} onChange={(v) => edit(() => (setWsOn(v), setErr("")))} /> : undefined;
  // 切点 ui.connect.desk (#741): 选了产品后窗口换成临时编辑台, 任务与设置在左, 怎么交给它与接哪个账号在右并钉在视野里; 没有账号这一栏时只有一列
  const main = slot && (
    <div className="flex min-w-0 flex-col gap-5">
      {noteLine}
      {/* 定时巡群的任务是主线: 选完 Agent 就写, 直接发送与复制提示词都带上; 示例产物在它下面, 名称与高级设置往后放 */}
      {taskField && (
        <>
          <ConnectTemplates list={fits} error={templates.error} retry={templates.retry} value={tplNow} draft={draft} disabled={locked} onChange={pickTemplate} />
          <Field label={taskField.label}>
            <Textarea rows={4} value={task} disabled={locked} onChange={(e) => edit(() => setTask(e.target.value))} placeholder={taskField.hint} data-connect-task="required" />
          </Field>
          {chosen && <TemplateSample t={chosen} />}
        </>
      )}
      <ConnectSettings kind={kind} product={product ?? undefined} workspace={withWs} place={place} afterName={wsRow} name={name} taken={inRoom} values={opts} disabled={locked} onName={(v) => edit(() => setNames((m) => ({ ...m, [slot]: v })))} onValues={(v) => edit(() => setValues((m) => ({ ...m, [kind]: v })))} />
      {line}
    </div>
  );
  const side = viaRow || targetRow;
  // 右半整列 (#745 主人: "是给蚂蚁用的吗"): 账号列表占窗口右半, 撑满视野高度在栏内滚动; 选产品那几行也进左栏, 右栏从顶上开始
  const desk = (top: ReactNode) => slot && side && (
    <div className="grid grid-cols-2 items-start gap-8" data-connect-desk="">
      <div className="flex min-w-0 flex-col gap-4">
        {top}
        {main}
      </div>
      <div className="sticky top-0 flex h-[calc(100vh-23rem)] min-h-0 min-w-0 flex-col gap-5 border-l border-border pl-8" data-connect-side="">
        {viaRow}
        {targetRow}
      </div>
    </div>
  );
  const form = slot && !side && main;

  const cloudTop = (
    <>
      {canPoll && <KitSegment label="云 Agent 怎么干活" value={mode} onChange={setMode} options={CLOUD_MODES.map((m) => ({ value: m, label: CLOUD_MODE_TAB[m] }))} />}
      {!AGENT_KIND_CAPS[kind].bridged && <p className="text-sm text-muted-foreground">{AGENT_KINDS[kind].line}</p>}
      {pick}
    </>
  );
  const cloud = (
    <div className="flex flex-col gap-4 pt-1" data-connect-pane="cloud">
      {desk(cloudTop) || (
        <>
          {cloudTop}
          {form}
        </>
      )}
    </div>
  );

  const local = (
    <div className="flex flex-col gap-4 pt-1" data-connect-pane="local">
      {desk(pick) || (
        <>
          {pick}
          {form}
        </>
      )}
    </div>
  );

  return (
    <KitOverlay open onClose={close} title={joined && !liveGrant ? "接入成功" : joined ? `${joined} 已接入` : CONNECT_AGENT} size={liveGrant ? "full" : slot || joined ? "desk" : "lg"} xOnly focusBody footer={push ? undefined : primary} bodyClass={liveGrant ? "min-h-0 flex-1" : slot || joined ? "-mx-2 min-h-0 flex-1 gap-5 overflow-y-auto px-2" : "-mx-2 gap-5 max-h-[calc(90vh-7rem)] overflow-y-auto px-2"}>
      <div className="flex min-h-0 flex-1 flex-col gap-5" data-agent-connect={joined ? "done" : liveGrant ? "live" : push ? pane : family}>
        {liveGrant ? (
          // 切点 ui.connect.live (#647 #653): 已自动接入就只留接入进度与内嵌对话, Agent 登录后也留着 (第 5 步打勾), 底部给 完成
          <ConnectLive grant={liveGrant} reload={reloadLive(channel, cred!)} pick={target} {...(joinedAt ? { joinedAt } : {})} />
        ) : joined ? (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-base" role="status" data-connect-done="">
              <CircleCheck className="size-12 text-success" />
              {connectJoinedText(joined)}
            </div>
            <div />
          </>
        ) : (
          <KitTabs value={push ? pane : family} onChange={(id) => (id === PUSH_TAB || id === BOTS_TAB ? (setPush(true), setPane(id)) : (setPush(false), setFamily(id as Family)))} items={[...FAMILIES.map((f) => ({ id: f, title: AGENT_FAMILY_LABEL[f], content: f === "cloud" ? cloud : local })), { id: PUSH_TAB, title: "消息推送", content: <PushKey /> }, { id: BOTS_TAB, title: "推送机器人", content: <PushBots channel={channel} /> }]} />
        )}
      </div>
    </KitOverlay>
  );
}
