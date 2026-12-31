import { Metric, type MetricTone } from "@hx/ui/ui/metric";
import type { ReactNode } from "react";
import type { KitBadge } from "./rows";
import type { KitTone } from "./tone.gen";

// 指标卡 (插件界面 1.13 metric, 与安卓 KitMetric 同名): 一个数字一张; 底层是 HX-UI Metric

/** Kit 的语义档 (同插件界面 ViewTone) 对到 HX-UI 件的语气, Timeline 同一套。 */
export const HX_TONE: Record<KitTone, MetricTone> = { default: "default", muted: "muted", primary: "info", success: "success", warning: "warning", danger: "destructive" };

/** 一个指标: 标签, 大号值 + 单位, 变化徽章, 小走势, 一行说明; plain 时放在区块卡片里 (不再套卡片, 只铺一层浅底)。 */
// size: sm 给页面里的事实格 (值是一两个词, 不是大数字, 如插件详情的平台 / 是否带服务端)
export function KitMetric({ label, value, unit, delta, spark, hint, tone = "default", icon, plain, size }: { label: string; value: ReactNode; unit?: string; delta?: KitBadge; spark?: number[]; hint?: string; tone?: KitTone; icon?: ReactNode; plain?: boolean; size?: "sm" | "default" | "lg" }) {
  return (
    <div data-kit="metric" className="h-full min-w-0">
      <Metric label={label} value={value} unit={unit} icon={icon} delta={delta?.text} deltaTone={HX_TONE[delta?.tone ?? "muted"]} spark={spark} hint={hint} tone={HX_TONE[tone]} variant={plain ? "plain" : "card"} size={size} className={plain ? "h-full rounded-lg bg-sem-muted/50 px-4 py-3" : "h-full"} />
    </div>
  );
}
