import { Button } from "@hx/ui/ui/button";
import { CopyField } from "@hx/ui/ui/copy-field";
import { useState, type ReactNode } from "react";
import { Group } from "../parts";

const TASK_PREVIEW_LINES = 6;

// 详情页的小部件: 提示条, 操作按钮, 任务提示词

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      {children}
    </p>
  );
}

export function Act({
  icon,
  children,
  onClick,
  disabled,
  danger,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled}
      onClick={onClick}
      className={`self-start ${danger ? "text-destructive" : ""}`}
    >
      {icon}
      {children}
    </Button>
  );
}

// 任务提示词: 插件让 Agent 干什么, 不含密钥, 可以单独复制给任何 Agent
export function Task({ task, installed }: { task: string; installed: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = open
    ? task
    : `${task.split("\n").slice(0, TASK_PREVIEW_LINES).join("\n")}\n...`;
  return (
    <Group title="任务提示词">
      <p className="text-xs text-muted-foreground">
        {installed
          ? "这个插件让 Agent 干的活, 不含密钥。想换一个 Agent, 复制这段即可; 接入本身仍用接入语。"
          : "装好后 Agent 会照这段干活, 不含密钥。"}
      </p>
      <CopyField
        value={shown}
        copyValue={task}
        multiline
        maxHeight={open ? 420 : 160}
      />
      <Button
        size="xs"
        variant="ghost"
        className="self-start"
        onClick={() => setOpen(!open)}
      >
        {open ? "收起" : "展开全文"}
      </Button>
    </Group>
  );
}
