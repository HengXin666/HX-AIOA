import type { PromptOption, TaskSnapshot } from "@hx-aioa/protocol";
import { useState, type ReactNode } from "react";
import { feed } from "../../core/feed";
import { actOf } from "./task-opts";
import { KitConfirm } from "../kit";

// 回答等待确认的任务 (Agent 栏, 总览, 群聊共用): 危险操作或 ask (群聊 "更多" 里的范围) 先二次确认; 返回 [回答函数, 确认框]
export function useAnswer(): [(task: TaskSnapshot, option: PromptOption, ask?: boolean) => void, ReactNode] {
  const [asking, setAsking] = useState<{ task: TaskSnapshot; option: PromptOption } | null>(null);
  const answer = (task: TaskSnapshot, option: PromptOption, ask = false) => {
    if (ask || task.prompt?.danger || option.style === "danger") return setAsking({ task, option });
    submit(task, option, false);
  };
  const dialog = (
    <KitConfirm
      open={asking !== null}
      onOpenChange={(o) => !o && setAsking(null)}
      title={`${asking?.option.label ?? ""}?`}
      description={asking ? `${asking.task.title}。这会触发真实操作。` : undefined}
      action={asking?.option.label ?? ""}
      danger
      onConfirm={() => {
        if (asking) submit(asking.task, asking.option, true);
        setAsking(null);
      }}
    />
  );
  return [answer, dialog];
}

function submit(task: TaskSnapshot, option: PromptOption, confirm: boolean): void {
  const a = actOf(option);
  feed.act(task.id, a.kind, a.option, confirm);
}
