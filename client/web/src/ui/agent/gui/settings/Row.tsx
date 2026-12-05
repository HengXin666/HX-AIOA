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

// 一行设置 (同 t3code SettingsRow): 左边标题与说明, 右边控件; 改过默认值时多一个 恢复默认
export function SettingRow({ title, desc, control, onReset }: { title: string; desc?: ReactNode; control: ReactNode; onReset?: () => void }) {
  return (
    <div className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <div className="text-sm text-foreground">{title}</div>
        {desc && <div className="text-xs text-muted-foreground">{desc}</div>}
      </div>
      {onReset && (
        <Button size="icon-sm" variant="ghost" aria-label={`${title}: 恢复默认`} title="恢复默认" onClick={onReset}>
          <RotateCcw />
        </Button>
      )}
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export const Rows = ({ children }: { children: ReactNode }) => <div className="flex flex-col divide-y">{children}</div>;
