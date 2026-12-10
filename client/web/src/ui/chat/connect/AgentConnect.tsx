import { AGENT_FAMILY_LABEL, AGENT_KINDS, CLOUD_MODE_TAB, CLOUD_MODES, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, type AgentJoinedFrame, type AgentProduct, type CloudMode, type CloudProduct, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Textarea } from "@hx/ui/ui/textarea";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, fill } from "../../../core/auth";
import { ctx } from "../../../core/ctx";
import { link } from "../../../core/link";
import { oneTime } from "../../../core/onboard-cache";
import { KitAvatar, KitChips, KitNotice, KitOverlay, KitSegment, KitTabs } from "../../kit";
import { KitCopy } from "../../kit/feedback";
import { CONNECT_AGENT } from "../agent-kinds";
import { FAMILIES, POLL_HINT, POLL_TASK, PRODUCT_PICK, USER_NOTE, autoIssue, credOf, kindOf, kindOfSlot, pollBody, productBrand, productOfSlot, productTags, slotOf, tokenRequest, unused, type Cred, type Family, type Slot } from "./connect-model";

export type ConnectStart = { family: Family; mode?: CloudMode; product?: AgentProduct; task?: string };
const TAG_PX = 18;

async function issue(channel: string, slot: Slot, task: string): Promise<Cred> {
  const kind = kindOfSlot(slot);
  if (kind === "cloud-poll") {
    const r = await api<OnboardResult>(fill(PATH_CHAT_AGENTS, channel), { method: "POST", body: JSON.stringify(pollBody(channel, task, productOfSlot(slot) as CloudProduct)) });
    oneTime.put(r.agent.sourceId, r);
    return { slot, ref: r.agent.keyId, line: r.prompt, copied: false };
  }
  const r = await ctx.issue(tokenRequest(kind, channel, productOfSlot(slot)));
  return { slot, ref: r.grant.id, line: r.prompt, copied: false };
}

// 生成了却没复制的凭据, 关窗或换格时收回, 不留没人用的令牌或 Agent
const drop = (channel: string, c: Cred) => (kindOfSlot(c.slot) === "cloud-poll" ? api(fill(PATH_CHAT_AGENT, channel, c.ref), { method: "DELETE" }) : ctx.revoke(c.ref));

const tagIcon = (p: AgentProduct, name: string): ReactNode => {
  const b = productBrand(p);
  return b ? <KitAvatar face={{ kind: "agent", brand: b }} name={name} size={TAG_PX} /> : <SquareTerminal className="size-4" />;
};
const TAGS: Record<Family, { value: AgentProduct; label: string; icon: ReactNode }[]> = {
  local: productTags("local").map((t) => ({ ...t, icon: tagIcon(t.value, t.label) })),
  cloud: productTags("cloud").map((t) => ({ ...t, icon: tagIcon(t.value, t.label) })),
};

/**
 * 会话输入卡 + 或群成员的 + → 接入 Agent (#534 #565 #571, 主人: "本地 Agent 只需要进行接入, 不需要说什么让他做什么。只有定时巡查的云 Agent 要写任务"):
 * 顶部 云 Agent | 本地 Agent; 两边都先点用的是哪个 (主人: "云 AGENT 这边 ... 它不是也应该像这样子能选的吗?"), 本地与用户触发点了就给那句话, 定时巡群写了每轮任务才颁发; 复制后等接入。start: 截图入口预选。
 */
export function AgentConnect({ channel, onClose, canPoll, start }: { channel: string; onClose: () => void; canPoll: boolean; start?: ConnectStart }) {
  const [family, setFamily] = useState<Family>(start?.family ?? "cloud");
  const [mode, setMode] = useState<CloudMode>(start?.mode ?? "user");
  // 两个 tab 各记各点的产品, 换 tab 回来还在
  const [picked, setPicked] = useState<Partial<Record<Family, AgentProduct>>>(start?.product ? { [start.family]: start.product } : {});
  const [task, setTask] = useState(start?.task ?? "");
  const [creds, setCreds] = useState<Partial<Record<Slot, Cred>>>({});
  const [busy, setBusy] = useState<Slot | null>(null);
  const [err, setErr] = useState("");
  const [joined, setJoined] = useState("");
  const kind = kindOf(family, canPoll ? mode : "user");
  const product = picked[family] ?? null;
  const slot = slotOf(kind, product);
  const cred = slot ? creds[slot] : undefined;
  const live = useRef({ creds, slot, pending: new Set<Slot>() });
  live.current.creds = creds;
  live.current.slot = slot;

  const make = (s: Slot) => {
    const { pending } = live.current;
    if (pending.has(s)) return;
    pending.add(s);
    setErr("");
    setBusy(s);
    issue(channel, s, task).then(
      (c) => (live.current.slot === s ? setCreds((m) => ({ ...m, [s]: c })) : void drop(channel, c).catch(() => undefined)),
      (e: unknown) => live.current.slot === s && setErr(e instanceof Error ? e.message : String(e)),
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

  // 到了一格就颁发 (定时巡群除外), 离开时收回没复制的那句
  useEffect(() => {
    if (!slot) return;
    if (autoIssue(slot) && !live.current.creds[slot]) make(slot);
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
  const editTask = (v: string) => {
    if (cred?.copied) return;
    if (slot) forget(slot);
    setTask(v);
  };

  const line = (
    <>
      {cred ? (
        <KitCopy field value={cred.line} multiline label="复制" onCopied={copied} data-connect-line="" />
      ) : busy === slot && slot ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spin size="sm" />
          正在生成
        </div>
      ) : null}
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
      <KitChips label={PRODUCT_PICK} wrap options={TAGS[family]} value={product} onChange={(p) => p && setPicked((m) => ({ ...m, [family]: p }))} />
    </div>
  );

  const cloud = (
    <div className="flex flex-col gap-4" data-connect-pane="cloud">
      {canPoll && <KitSegment label="云 Agent 怎么干活" value={mode} onChange={setMode} options={CLOUD_MODES.map((m) => ({ value: m, label: CLOUD_MODE_TAB[m] }))} />}
      <p className="text-sm text-muted-foreground">{AGENT_KINDS[kind].line}</p>
      {pick}
      {product &&
        (kind === "cloud-poll" ? (
          <>
            <Field label={POLL_TASK}>
              <Textarea rows={3} value={task} disabled={cred?.copied || busy === slot} onChange={(e) => editTask(e.target.value)} placeholder={POLL_HINT} data-connect-task="" />
            </Field>
            {!cred && busy !== slot && (
              <div className="flex justify-end">
                <Button disabled={!task.trim()} onClick={() => slot && make(slot)} data-connect-make="">
                  生成一句话
                </Button>
              </div>
            )}
            {line}
          </>
        ) : (
          <>
            {line}
            <p className="text-xs text-muted-foreground" data-connect-note="">
              {USER_NOTE}
            </p>
          </>
        ))}
    </div>
  );

  const local = (
    <div className="flex flex-col gap-4" data-connect-pane="local">
      {pick}
      {product && line}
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
