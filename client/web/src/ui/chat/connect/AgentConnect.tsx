import { AGENT_FAMILY_LABEL, AGENT_FAMILY_LINE, AGENT_KINDS, CLOUD_MODE_TAB, CLOUD_MODES, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, type AgentJoinedFrame, type AgentKind, type CloudMode, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, Cloud, Laptop, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, fill } from "../../../core/auth";
import { ctx } from "../../../core/ctx";
import { link } from "../../../core/link";
import { oneTime } from "../../../core/onboard-cache";
import { KitNotice, KitOverlay, KitRow, KitRowGroup, KitSegment } from "../../kit";
import { FAMILIES, credOf, kindOf, pollBody, tokenRequest, unused, type Cred, type Family } from "./connect-model";
import { KitCopy } from "../../kit/feedback";
import { CONNECT_AGENT } from "../agent-kinds";

const ICON: Record<Family, LucideIcon> = { cloud: Cloud, local: Laptop };
type Step = "pick" | "line" | "done";
export type ConnectStart = { family: Family; mode?: CloudMode };

async function issue(channel: string, kind: AgentKind): Promise<Cred> {
  if (kind === "cloud-poll") {
    const r = await api<OnboardResult>(fill(PATH_CHAT_AGENTS, channel), { method: "POST", body: JSON.stringify(pollBody(channel)) });
    oneTime.put(r.agent.sourceId, r);
    return { kind, ref: r.agent.keyId, line: r.prompt, copied: false };
  }
  const r = await ctx.issue(tokenRequest(kind, channel));
  return { kind, ref: r.grant.id, line: r.prompt, copied: false };
}

// 生成了却没复制的凭据, 关窗时收回, 不留没人用的令牌或 Agent
const drop = (channel: string, c: Cred) => (c.kind === "cloud-poll" ? api(fill(PATH_CHAT_AGENT, channel, c.ref), { method: "DELETE" }) : ctx.revoke(c.ref));

/**
 * 会话输入卡 + 或群成员的 + → 接入 Agent (#534 #565, 主人: "只能点击关闭才能关闭"; "UI 要非常简洁, 要让完全不懂的人都能用上"): 选云 / 本地 → 一句话与复制 → 正在等待接入 → 已接入。
 * 第二步进来才颁发, 每种只颁一次; 服务端看到凭据第一次被用上时推 agent_joined。start: 截图入口直接停在第二步。
 */
export function AgentConnect({ channel, onClose, canPoll, start }: { channel: string; onClose: () => void; canPoll: boolean; start?: ConnectStart }) {
  const [family, setFamily] = useState<Family>(start?.family ?? "cloud");
  const [mode, setMode] = useState<CloudMode>(start?.mode ?? "user");
  const [step, setStep] = useState<Step>(start ? "line" : "pick");
  const [joined, setJoined] = useState("");
  const [creds, setCreds] = useState<Partial<Record<AgentKind, Cred>>>({});
  const [err, setErr] = useState("");
  const asked = useRef(new Set<AgentKind>());
  const all = useRef<(Cred | undefined)[]>([]);
  all.current = Object.values(creds);
  const kind = kindOf(family, canPoll ? mode : "user");
  const cred = creds[kind];

  useEffect(() => {
    if (step !== "line" || asked.current.has(kind)) return;
    asked.current.add(kind);
    setErr("");
    issue(channel, kind).then(
      (c) => setCreds((m) => ({ ...m, [kind]: c })),
      (e: unknown) => setErr(e instanceof Error ? e.message : String(e)),
    );
  }, [step, kind, channel]);

  useEffect(
    () =>
      link.frames.on((f) => {
        if (f.t !== "agent_joined") return;
        const j = f as unknown as AgentJoinedFrame;
        if (!credOf(all.current, j.ref)) return;
        setJoined(j.name);
        setStep("done");
      }),
    [],
  );

  const close = () => {
    for (const c of unused(all.current)) void drop(channel, c).catch(() => undefined);
    onClose();
  };
  const copied = () => setCreds((m) => (cred ? { ...m, [kind]: { ...cred, copied: true } } : m));
  const title = step === "pick" ? CONNECT_AGENT : step === "line" ? "把这句话发给它" : "接入成功";

  return (
    <KitOverlay open onClose={close} title={title} xOnly bodyClass="gap-5">
      <div className="flex flex-1 flex-col gap-5" data-agent-connect={step}>
        {step === "pick" && (
          <>
            {/* 两行各带一句说明, 点即进下一步 (#569: 原来只有分段和 "确定", 下面一大片空白) */}
            <KitRowGroup>
              {FAMILIES.map((f) => {
                const Icon = ICON[f];
                const pick = () => { setFamily(f); setStep("line"); };
                return <KitRow key={f} title={AGENT_FAMILY_LABEL[f]} sub={AGENT_FAMILY_LINE[f]} media={<Icon />} icon onOpen={pick} attrs={{ "data-connect-pick": f }} />;
              })}
            </KitRowGroup>
          </>
        )}
        {step === "line" && (
          <div className="flex flex-1 flex-col gap-4">
            {family === "cloud" && canPoll && (
              <KitSegment label="云 Agent 怎么干活" value={mode} onChange={setMode} options={CLOUD_MODES.map((m) => ({ value: m, label: CLOUD_MODE_TAB[m] }))} />
            )}
            {family === "cloud" && <p className="text-sm text-muted-foreground">{AGENT_KINDS[kind].line}</p>}
            {cred ? (
              <KitCopy field value={cred.line} multiline label="复制" onCopied={copied} data-connect-line="" />
            ) : err ? (
              <KitNotice tone="danger">{err}</KitNotice>
            ) : (
              <Spin size="md" label="正在生成" />
            )}
            {cred?.copied && (
              <div className="flex items-center justify-center gap-3 py-6 text-sm text-muted-foreground" role="status" data-connect-wait="">
                <Spin size="md" />
                正在等待接入
              </div>
            )}
          </div>
        )}
        {step === "done" && (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-base" role="status" data-connect-done="">
              <CircleCheck className="size-12 text-success" />
              {joined} 已接入
            </div>
            <div className="flex justify-end">
              <Button onClick={close}>完成</Button>
            </div>
          </>
        )}
      </div>
    </KitOverlay>
  );
}
