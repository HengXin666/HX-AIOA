import {
  VIEW_FEATS_V113,
  viewFeatsQuery,
  type ViewReply,
  type ViewFeat,
  type ViewField,
  ViewRow,
  ViewScalar,
  ViewTime,
  ViewTone,
  ViewTreeNode,
} from "@hx-aioa/protocol";

// 插件界面 (#209) 的纯逻辑: 时刻怎么显示, 语义色映射, 表单初值与提交值; 与安卓 kit/PluginViewFmt.kt 同一套规则
export const SECOND = 1000;
// Web 画得了的新节点与字段 (#2351, ?vf=): 界面, 动作, 插槽请求都带, 没列的由宿主降级成老节点; 新接上一样加一样
// 1.13 (P3, W4): 15 种新节点与 head lead tabx emptyx facts pop ask toastx 全部画得了 (ui/pview/ViewV113.tsx)
export const WEB_VIEW_FEATS: readonly ViewFeat[] = ["hero", "rating", "sheet", "rail", "rows", "aux", "chip", "cover", "stars", "block", "optimistic", ...VIEW_FEATS_V113];
export const WEB_VF = viewFeatsQuery(WEB_VIEW_FEATS);
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const pad = (n: number) => String(n).padStart(2, "0");

/** 精确到秒的时长: 59 秒, 3 分 5 秒, 2 小时 10 分, 3 天 4 小时。 */
export function span(ms: number): string {
  const s = Math.max(0, Math.floor(ms / SECOND));
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  if (ms < DAY)
    return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
  return `${Math.floor(ms / DAY)} 天 ${Math.floor((ms % DAY) / HOUR)} 小时`;
}

/** 按 fmt 显示一个时刻; ago / in 要拿每秒走的 now。 */
export function timeText(t: ViewTime, now: number): string {
  const d = new Date(t.at);
  switch (t.fmt) {
    case "ago":
      return `${span(now - t.at)}前`;
    case "in":
      return t.at <= now ? "随时" : `${span(t.at - now)}后`;
    case "clock":
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    case "date":
      return `${d.getMonth() + 1}-${d.getDate()}`;
    case "span":
      return span(now - t.at);
    default:
      return `${d.getMonth() + 1}-${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
}

export const TONE_TEXT: Record<ViewTone, string> = {
  default: "",
  muted: "text-muted-foreground",
  primary: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
};
export const TONE_DOT = {
  default: "muted",
  muted: "muted",
  primary: "info",
  success: "success",
  warning: "warning",
  danger: "destructive",
} as const satisfies Record<ViewTone, string>;
export const TONE_ALERT = {
  default: "default",
  muted: "default",
  primary: "info",
  success: "success",
  warning: "warning",
  danger: "destructive",
} as const satisfies Record<ViewTone, string>;
export const TONE_BAR = {
  default: "default",
  muted: "default",
  primary: "default",
  success: "success",
  warning: "warning",
  danger: "destructive",
} as const satisfies Record<ViewTone, string>;

export type FormValues = Record<string, ViewScalar>;

/** 表单初值: 字段给了 value 用它, 开关缺省关, select 缺省第一项, 其余空串。 */
export function formInit(fields: ViewField[]): FormValues {
  return Object.fromEntries(
    fields.map((f) => [
      f.name,
      f.value ??
        (f.type === "switch"
          ? false
          : f.type === "stars"
            ? 0
            : f.type === "select"
              ? (f.options?.[0]?.value ?? "")
              : ""),
    ]),
  );
}

/** 提交值: 数字字段转数, 空的数字字段不带; 文字去掉首尾空白。 */
export function formOut(fields: ViewField[], v: FormValues): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    const x = v[f.name];
    if (f.type === "number") {
      if (x !== "" && x !== undefined && Number.isFinite(Number(x)))
        out[f.name] = Number(x);
    } else if (typeof x === "string") out[f.name] = x.trim();
    else if (x !== undefined) out[f.name] = x;
  }
  return out;
}

/** 树初始展开的节点: 写了 open 的按它, 没写的第一层展开, 更深的收起。 */
export function treeOpen(
  nodes: ViewTreeNode[],
  level = 1,
  out = new Set<string>(),
): Set<string> {
  for (const g of nodes) {
    if (g.open ?? level === 1) out.add(g.id);
    if (g.children) treeOpen(g.children, level + 1, out);
  }
  return out;
}

/** 行能不能点开: 收起只给名称, 次行与当前值, 其余 (走势, 变化, 时刻, 来源, 详情, 链接, 开关, 操作) 都在点开后。 */
export function rowOpenable(r: ViewRow): boolean {
  // pin 行 (#612) 的动作已常显, 不再就地展开: 一行只有一种点法
  return (
    !r.pin &&
    !!(
      r.detail?.length ||
      r.links?.length ||
      (r.spark?.length ?? 0) > 1 ||
      r.toggle ||
      r.actions?.length ||
      r.time ||
      r.delta ||
      (r.note && r.subtitle)
    )
  );
}

// 走势图从 0 画起时几百元的波动在两万元上看不出, 减去低于最小值一截的底再画
const SPARK_PAD = 0.25;

/** 走势的形状: 只保留起伏 (值减去 最小值 - 振幅 × SPARK_PAD), 全平时原样。 */
export function sparkShape(v: number[]): number[] {
  const lo = Math.min(...v);
  const amp = Math.max(...v) - lo;
  if (!amp) return v;
  const base = lo - amp * SPARK_PAD;
  return v.map((x) => x - base);
}

/** 回包 toast 的语气 (1.13 toastx): 危险是出错样式, 警告, 主色是提示, 其余照旧是成功。 */
export function toastKind(r: Pick<ViewReply, "tone">): "success" | "error" | "warning" | "info" {
  switch (r.tone) {
    case "danger":
      return "error";
    case "warning":
      return "warning";
    case "primary":
    case "muted":
      return "info";
    default:
      return "success";
  }
}
