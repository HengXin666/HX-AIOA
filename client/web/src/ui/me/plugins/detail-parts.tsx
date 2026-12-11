import { Button } from "@hx/ui/ui/button";
import type { ReactNode } from "react";

// 详情页的小部件: 提示条, 操作按钮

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
