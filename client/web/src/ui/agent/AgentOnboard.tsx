import { ACCESS_STEP_LABELS, MAX_AGENT_TASK, PATH_CHAT_AGENTS, type AccessStep, type AgentMode, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { agentBus } from "../../core/agent-bus";
import { api, fill } from "../../core/auth";
import { useClientPrompts } from "../../core/client-prompts";
import { CLOUD_AGENT_LABEL } from "../../core/constants";
import { oneTime } from "../../core/onboard-cache";
import { AccessSteps } from "../chat/access/AccessSteps";
import { MODE_CHOICES, TASK_CUSTOM, TASK_EXAMPLE, TASK_TIPS, TXT_AGENT_INTRO, TXT_MODE_HINT, TXT_SCHEDULE } from "./onboard-text";

// 接入群 Agent (#161 #201): 居中弹窗, 只能点按钮关; 填的内容随手存进本标签页, 误关再开还在。
// 生成后 Agent 就存在服务端了, 直接转到它的设置窗口 "接入" 页: 步骤, 接入语, 等它报到都在那里。
const NAME_MAX = 40;
const SOFT_BOX = "rounded-lg bg-muted/60 px-3 py-2 text-sm";
const DRAFT = "aioa.onboard.draft.";
const keep = (e: Event) => e.preventDefault();
type Draft = { name: string; task: string; mode: AgentMode };
const EMPTY: Draft = { name: "", task: "", mode: "full" };

function loadDraft(channel: string): Draft {
  try {
    return { ...EMPTY, ...(JSON.parse(sessionStorage.getItem(DRAFT + channel) ?? "{}") as Partial<Draft>) };
  } catch {
    return EMPTY;
  }
}

// 还没生成时的步骤: 第一步正在填
const PLAN: AccessStep[] = (Object.keys(ACCESS_STEP_LABELS) as AccessStep["key"][]).map((key, i) => ({ key, label: ACCESS_STEP_LABELS[key], state: i ? "todo" : "current", hint: i ? "" : "填好名字就能生成" }));

export function AgentOnboard({ channel, open, onClose }: { channel: string; open: boolean; onClose: () => void }) {
  const [d, setD] = useState<Draft>(() => loadDraft(channel));
  const [busy, setBusy] = useState(false);
  const texts = useClientPrompts();
  const templates = [...(texts.state?.tasks ?? []), TASK_CUSTOM];
  useEffect(() => {
    if (open) setD(loadDraft(channel));
  }, [open, channel]);
  const set = (p: Partial<Draft>) =>
    setD((o) => {
      const next = { ...o, ...p };
      sessionStorage.setItem(DRAFT + channel, JSON.stringify(next));
      return next;
    });
  const create = async () => {
    setBusy(true);
    try {
      const body = { name: d.name.trim(), reads: [channel], mode: d.mode, ...(d.task.trim() ? { task: d.task.trim() } : {}) };
      const r = await api<OnboardResult>(fill(PATH_CHAT_AGENTS, channel), { method: "POST", body: JSON.stringify(body) });
      oneTime.put(r.agent.sourceId, r);
      sessionStorage.removeItem(DRAFT + channel);
      setD(EMPTY);
      onClose();
      agentBus.emit({ channel, keyId: r.agent.keyId, sourceId: r.agent.sourceId, tab: "access" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent onInteractOutside={keep} onPointerDownOutside={keep} onEscapeKeyDown={keep} className="flex max-h-[90dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>接入{CLOUD_AGENT_LABEL}</DialogTitle>
          <DialogDescription>{TXT_AGENT_INTRO}</DialogDescription>
        </DialogHeader>
        <AccessSteps steps={PLAN} now={Date.now()} />
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          <label className="flex flex-col gap-1 text-sm font-medium">
            叫什么
            <Input value={d.name} maxLength={NAME_MAX} placeholder="如 整理员" onChange={(e) => set({ name: e.target.value })} />
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">让它做什么</span>
            <div className="flex flex-wrap gap-1.5">
              {templates.map((t) => (
                <Button key={t.key} size="sm" variant={d.task === t.task && t.task ? "default" : "outline"} onClick={() => set({ task: t.task })}>
                  {t.label}
                </Button>
              ))}
            </div>
            {texts.error && <p className="text-xs text-destructive">默认任务没有取到: {texts.error}</p>}
            <Textarea value={d.task} maxLength={MAX_AGENT_TASK} rows={3} placeholder="可以留空, 之后在群里跟它说" onChange={(e) => set({ task: e.target.value })} />
          </div>
          <details className={SOFT_BOX}>
            <summary className="cursor-pointer font-medium">任务怎么写</summary>
            <p className="mt-2">像交代给同事一样, 一两句写清四件事:</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              {TASK_TIPS.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
            <p className="mt-2 text-xs text-muted-foreground">{TASK_EXAMPLE}</p>
          </details>
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">接法</span>
            <div className="flex flex-wrap gap-1.5">
              {MODE_CHOICES.map((m) => (
                <Button key={m.mode} size="sm" variant={d.mode === m.mode ? "default" : "outline"} onClick={() => set({ mode: m.mode })}>
                  {m.label}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{TXT_MODE_HINT}</p>
          </div>
          {d.mode === "full" && <p className="text-xs text-muted-foreground">{TXT_SCHEDULE}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            稍后再说
          </Button>
          <Button disabled={!d.name.trim() || busy} onClick={() => void create()}>
            {busy ? "正在生成..." : "生成密钥与接入语"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
