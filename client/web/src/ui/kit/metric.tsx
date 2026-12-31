import type { ReactNode } from "react";
import { HX_TONE, Metric } from "./hx-next";
import type { KitBadge } from "./rows";
import type { KitTone } from "./tone.gen";

// 指标卡 (插件界面 1.13 metric, 与安卓 KitMetric 同名): 一个数字一张; 底层是 HX-UI Metric (2.32.0 发版前经 hx-next.tsx 垫片)

/** 一个指标: 标签, 大号值 + 单位, 变化徽章, 小走势, 一行说明; plain 时放在区块卡片里 (不再套卡片)。 */
export function KitMetric({ label, value, unit, delta, spark, hint, tone = "default", icon, plain }: { label: string; value: ReactNode; unit?: string; delta?: KitBadge; spark?: number[]; hint?: string; tone?: KitTone; icon?: ReactNode; plain?: boolean }) {
  return (
    <div data-kit="metric" className="h-full min-w-0">
      <Metric label={label} value={value} unit={unit} icon={icon} delta={delta?.text} deltaTone={HX_TONE[delta?.tone ?? "muted"]} spark={spark} hint={hint} tone={HX_TONE[tone]} variant={plain ? "plain" : "card"} />
    </div>
  );
}
