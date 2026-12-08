import { AGENT_FAMILY_LABEL, AGENT_KINDS, CLOUD_MODE_TAB, CLOUD_MODES, PATH_CHAT_AGENT, PATH_CHAT_AGENTS, type AgentJoinedFrame, type AgentKind, type CloudMode, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Chip, ChipGroup } from "@hx/ui/ui/chip-group";
import { CopyField } from "@hx/ui/ui/copy-field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Spin } from "@hx/ui/ui/spin";
import { CircleCheck, Cloud, Laptop, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, fill } from "../../../core/auth";
import { ctx } from "../../../core/ctx";
import { link } from "../../../core/link";
import { oneTime } from "../../../core/onboard-cache";
import { KitNotice } from "../../kit";
import { FAMILIES, credOf, kindOf, pollBody, tokenRequest, unused, type Cred, type Family } from "./connect-model";

const keep = (e: Event) => e.preventDefault();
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
 * 群成员的 + → 接入 Agent (#534, 主人: "只能点击关闭才能关闭"; "UI 要非常简洁, 要让完全不懂的人都能用上"): 选云 / 本地 → 一句话与复制 → 正在等待接入 → 已接入。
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
  const title = step === "pick" ? "接入 Agent" : step === "line" ? "把这句话发给它" : "接入成功";

  return (
    <Dialog open onOpenChange={(v) => !v && close()}>
      <DialogContent onInteractOutside={keep} onPointerDownOutside={keep} onEscapeKeyDown={keep} className="flex min-h-[420px] flex-col gap-5 sm:max-w-xl" data-agent-connect={step}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">群里接入 Agent</DialogDescription>
        </DialogHeader>
        {step === "pick" && (
          <>
            <div className="flex flex-col gap-3" role="radiogroup" aria-label="Agent 类型">
              {FAMILIES.map((f) => {
                const Icon = ICON[f];
                const on = family === f;
                return (
                  <Button key={f} role="radio" aria-checked={on} variant={on ? "secondary" : "outline"} className={`h-14 justify-start gap-3 text-base ${on ? "ring-2 ring-primary" : ""}`} onClick={() => setFamily(f)} data-family={f}>
                    <Icon className="size-5" />
                    {AGENT_FAMILY_LABEL[f]}
                  </Button>
                );
              })}
            </div>
            <DialogFooter className="mt-auto">
              <Button onClick={() => setStep("line")} data-connect-next="">
                确定
              </Button>
            </DialogFooter>
          </>
        )}
        {step === "line" && (
          <div className="flex flex-1 flex-col gap-4">
            {family === "cloud" && canPoll && (
              <ChipGroup aria-label="云 Agent 怎么干活" value={mode} onValueChange={(v) => v && setMode(v as CloudMode)}>
                {CLOUD_MODES.map((m) => (
                  <Chip key={m} value={m} data-mode={m}>
                    {CLOUD_MODE_TAB[m]}
                  </Chip>
                ))}
              </ChipGroup>
            )}
            {family === "cloud" && <p className="text-sm text-muted-foreground">{AGENT_KINDS[kind].line}</p>}
            {cred ? (
              <CopyField value={cred.line} multiline copyLabel="复制" onCopy={copied} data-connect-line="" />
            ) : err ? (
              <KitNotice tone="danger">{err}</KitNotice>
            ) : (
              <Spin size="md" label="正在生成" />
            )}
            {cred?.copied && (
              <div className="mt-auto flex items-center justify-center gap-3 py-6 text-sm text-muted-foreground" role="status" data-connect-wait="">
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
            <DialogFooter>
              <Button onClick={close}>完成</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
