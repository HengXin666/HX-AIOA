import { Badge } from "@hx/ui/ui/badge";
import { Kbd, KbdGroup } from "@hx/ui/ui/kbd";
import { Steps, type StepStatus } from "@hx/ui/ui/steps";
import type { ReactNode } from "react";
import { KitCopy } from "./feedback";
import type { KitBadge as KitBadgeData } from "./rows";
import { KIT_BADGE, KIT_DOT } from "./tone.gen";

// 插件界面 1.13 的小件 (与安卓同名): 状态与标签组, 快捷键, 步骤清单, 头像组, 可复制的值, 并排列; 都只拼 HX-UI 原子件
export type KitBadge = KitBadgeData;
const MUTED = "text-xs text-sem-text-muted";
const COLS = { 2: "grid-cols-2", 3: "grid-cols-3" } as const;

/** 状态 (一个语气圆点 + 字, live 跳动, 后跟一句说明) 或一组标签 (items)。 */
export function KitBadge({ items, text, tone = "muted", live, hint }: { items?: KitBadge[]; text?: string; tone?: KitBadge["tone"]; live?: boolean; hint?: string }) {
  if (items)
    return (
      <div data-kit="badges" className="flex flex-wrap items-center gap-1.5">
        {items.map((b, i) => (
          <Badge key={`${b.text}-${i}`} variant="outline" dot={KIT_BADGE[b.tone ?? "muted"]} live={b.live}>
            {b.text}
          </Badge>
        ))}
      </div>
    );
  return (
    <div data-kit="status" className="flex min-w-0 items-center gap-2">
      <Badge variant="outline" dot={KIT_BADGE[tone]} live={live}>
        {text}
      </Badge>
      {hint && <span className={`truncate ${MUTED}`}>{hint}</span>}
    </div>
  );
}

/** 快捷键: 一组键帽, 前面可带一句说明。 */
export function KitKbd({ keys, label }: { keys: string[]; label?: string }) {
  return (
    <div data-kit="kbd" className="flex items-center gap-2">
      {label && <span className={MUTED}>{label}</span>}
      <KbdGroup>
        {keys.map((k, i) => (
          <Kbd key={`${k}-${i}`}>{k}</Kbd>
        ))}
      </KbdGroup>
    </div>
  );
}

export type KitStep = { id: string; title: string; status: StepStatus; note?: string };

/** 步骤清单: 完成 / 进行中 / 待办 / 出错四态, 一步一行带说明 (HX-UI Steps 竖排); labels 是读屏念的状态字。 */
export function KitStepList({ items, labels }: { items: KitStep[]; labels: Record<StepStatus, string> }) {
  return (
    <div data-kit="steps" className="min-w-0">
      <Steps orientation="vertical" statusLabels={labels} items={items.map((s) => ({ value: s.id, title: s.title, description: s.note, status: s.status }))} />
    </div>
  );
}

/** 头像组: 叠排, 超出 max 写 +n, 后跟一句说明; 头像由调用方按 uid 画好 (人只经 PersonAvatar)。 */
export function KitAvatars({ items, max, label }: { items: { key: string; name: string; face: ReactNode }[]; max?: number; label?: string }) {
  const shown = max ? items.slice(0, max) : items;
  const rest = items.length - shown.length;
  return (
    <div data-kit="avatars" className="flex min-w-0 items-center gap-2">
      <span className="flex items-center -space-x-1.5" title={items.map((p) => p.name).join(", ")}>
        {shown.map((p) => (
          <span key={p.key} className="rounded-full ring-2 ring-sem-card">
            {p.face}
          </span>
        ))}
        {rest > 0 && <span className="z-10 grid size-6 place-items-center rounded-full bg-sem-muted text-[10px] font-medium text-sem-text-muted ring-2 ring-sem-card tabular-nums">+{rest}</span>}
      </span>
      {label && <span className={`truncate ${MUTED}`}>{label}</span>}
    </div>
  );
}

/** 一个可复制的值: 标签 (同小事实的标签档) + 只读等宽框 + 复制; mask 时打码 (令牌, 地址)。 */
export function KitCopyView({ label, value, mask }: { label: string; value: string; mask?: boolean }) {
  return (
    <div data-kit="copy" className="flex min-w-0 flex-col gap-1">
      <span className={MUTED}>{label}</span>
      <KitCopy field value={value} masked={mask} />
    </div>
  );
}

/** 并排 2 或 3 列 (Web 只做电脑宽度), 每列一串内容。 */
export function KitColumns({ cols, children }: { cols: 2 | 3; children: ReactNode }) {
  return (
    <div data-kit="columns" className={`grid min-w-0 items-stretch gap-4 ${COLS[cols]}`}>
      {children}
    </div>
  );
}

/** 一个语气圆点 (行首 lead.dot): 只是辅助, 字仍要说清状态。 */
export function KitDot({ tone = "muted" }: { tone?: KitBadge["tone"] }) {
  return (
    <span aria-hidden data-kit="dot" className="grid size-8 place-items-center">
      <span className="size-2 rounded-full" style={{ background: KIT_DOT[tone] }} />
    </span>
  );
}
