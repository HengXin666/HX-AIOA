import { MAX_AGENT_TASK } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { useState } from "react";
import { useClientPrompts } from "../../../core/client-prompts";
import { MODE_CHOICES, TASK_CUSTOM, TASK_EXAMPLE, TASK_TIPS, TXT_MODE_HINT, TXT_SCHEDULE } from "../../agent/onboard-text";
import { EMPTY_POLL, type PollDraft } from "./connect-model";

export const NAME_MAX = 40;
const SOFT_BOX = "rounded-lg bg-muted/60 px-3 py-2 text-sm";
const DRAFT = "aioa.onboard.draft.";

/** 定时巡群的草稿随手存进本标签页, 误关再开还在。 */
export function usePollDraft(channel: string): [PollDraft, (p: Partial<PollDraft>) => void, () => void] {
  const [d, setD] = useState<PollDraft>(() => {
    try {
      return { ...EMPTY_POLL, ...(JSON.parse(sessionStorage.getItem(DRAFT + channel) ?? "{}") as Partial<PollDraft>) };
    } catch {
      return EMPTY_POLL;
    }
  });
  const set = (p: Partial<PollDraft>) =>
    setD((o) => {
      const next = { ...o, ...p };
      sessionStorage.setItem(DRAFT + channel, JSON.stringify(next));
      return next;
    });
  const clear = () => {
    sessionStorage.removeItem(DRAFT + channel);
    setD(EMPTY_POLL);
  };
  return [d, set, clear];
}

/** 定时巡群 tab: 名字, 每轮任务 (服务端下发的默认任务), 接法; 沿用原接入向导 (#161 #168)。 */
export function PollForm({ d, set }: { d: PollDraft; set: (p: Partial<PollDraft>) => void }) {
  const texts = useClientPrompts();
  const templates = [...(texts.state?.tasks ?? []), TASK_CUSTOM];
  return (
    <div className="flex flex-col gap-3">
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
  );
}
