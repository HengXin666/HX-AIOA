import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@hx/ui/ui/avatar";
import { AnimatePresence, m } from "motion/react";
import { spring } from "@hx/ui/motion";
import { KIND_TONE, KIND_ZH, labelStyle, type IssueKind, type IssueLabel } from "../../../../agentgui/issue";

const VIEW = "0 0 16 16";
const STROKE = 1.6;
const DRAW = { pathLength: 1, opacity: 1 };
const HIDE = { pathLength: 0, opacity: 0 };

/**
 * Issue 状态图标 (SVG, 跟随 currentColor): 打开 = 圆环 + 实心点, 已完成 = 圆环 + 对勾 (描出来), 不打算做 = 圆环 + 斜杠。
 * 状态切换时内部图形交叉淡入, 对勾 / 斜杠用路径描绘动画; 系统减弱动效时直接到终态 (MotionProvider reducedMotion=user)。
 */
export function IssueGlyph({ kind, className = "size-4", title }: { kind: IssueKind; className?: string; title?: string }) {
  return (
    <svg viewBox={VIEW} className={`shrink-0 ${KIND_TONE[kind]} ${className}`} fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={title ?? KIND_ZH[kind]}>
      <m.circle cx="8" cy="8" r="6.4" initial={false} animate={{ strokeDasharray: kind === "dropped" ? "2.2 2" : "0 0" }} />
      <AnimatePresence initial={false} mode="popLayout">
        {kind === "open" && <m.circle key="dot" cx="8" cy="8" r="2" fill="currentColor" stroke="none" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring.bouncy} />}
        {kind === "done" && <m.path key="check" d="M5.2 8.3 7.2 10.2 10.9 6" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.3 }} />}
        {kind === "dropped" && <m.path key="slash" d="M5.4 10.6 10.6 5.4" initial={HIDE} animate={DRAW} exit={HIDE} transition={{ duration: 0.25 }} />}
      </AnimatePresence>
    </svg>
  );
}

/** 状态药丸: 图标 + 文字 + 淡底, 三者一起表达, 不只靠颜色 */
export function IssueStatePill({ kind }: { kind: IssueKind }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border border-current/25 bg-current/10 px-2 py-0.5 text-xs font-medium ${KIND_TONE[kind]}`}>
      <IssueGlyph kind={kind} className="size-3.5" />
      <m.span key={kind} initial={{ opacity: 0, y: 2 }} animate={{ opacity: 1, y: 0 }}>
        {KIND_ZH[kind]}
      </m.span>
    </span>
  );
}

/** 标签: 颜色取仓库的标签色 (圆点原色, 底色与边框按比例淡化), 文字用前景色 */
export function LabelChip({ label, onClick }: { label: IssueLabel; onClick?: () => void }) {
  const body = (
    <>
      <span className="size-2 shrink-0 rounded-full bg-(--lb,var(--muted-foreground))" />
      <span className="truncate">{label.name}</span>
    </>
  );
  const cls = "inline-flex max-w-40 items-center gap-1 rounded-full border bg-muted px-1.5 py-px text-[11px] leading-4 text-foreground";
  return onClick ? (
    <m.span role="button" tabIndex={0} whileTap={{ scale: 0.94 }} className={`${cls} cursor-pointer hover:brightness-110`} style={labelStyle(label.color)} title={label.desc || label.name} onClick={(e) => (e.stopPropagation(), onClick())} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), onClick())}>
      {body}
    </m.span>
  ) : (
    <span className={cls} style={labelStyle(label.color)} title={label.desc || label.name}>
      {body}
    </span>
  );
}

const MAX_FACES = 3;
/** 头像组: 取名字首字母, 超过三人显示 +n */
export function People({ names, size = "sm" }: { names: string[]; size?: "sm" | "default" }) {
  if (!names.length) return null;
  return (
    <AvatarGroup title={names.join(", ")}>
      {names.slice(0, MAX_FACES).map((n) => (
        <Avatar key={n} size={size}>
          <AvatarFallback className="text-[10px] font-medium">{n.slice(0, 2).toUpperCase()}</AvatarFallback>
        </Avatar>
      ))}
      {names.length > MAX_FACES && <AvatarGroupCount className="text-[10px]">+{names.length - MAX_FACES}</AvatarGroupCount>}
    </AvatarGroup>
  );
}

/** 评论数: 小气泡 SVG + 数字 */
export function CommentCount({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={`${n} 条评论`}>
      <svg viewBox={VIEW} className="size-3.5" fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinejoin="round" aria-hidden>
        <path d="M2.5 3.5h11v7.2H7.3L4.5 13v-2.3h-2z" />
      </svg>
      <span className="num">{n}</span>
    </span>
  );
}
