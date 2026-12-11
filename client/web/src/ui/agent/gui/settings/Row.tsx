import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";

// 设置分区卡片 (同 t3code SettingsSection)
export function Section({ title, children, sub, action }: { title: string; sub?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-foreground">{title}</h3>
          {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

// 行尾控件 (行本身是 KitRow, #535): 改过默认值时控件前多一个 恢复默认
export function ResetCtl({ title, onReset, children }: { title: string; onReset?: () => void; children: ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {onReset && (
        <Button size="icon-sm" variant="ghost" aria-label={`${title}: 恢复默认`} title="恢复默认" onClick={onReset}>
          <RotateCcw />
        </Button>
      )}
      {children}
    </span>
  );
}
