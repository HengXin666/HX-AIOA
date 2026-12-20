import { Button } from "@hx/ui/ui/button";
import { CopyField as HxCopyField, copyToClipboard, type CopyFieldProps } from "@hx/ui/ui/copy-field";
import { Toaster } from "@hx/ui/ui/sonner";
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast, type ExternalToast } from "sonner";
import { COPIED, COPIED_MS, COPY_FAILED, RETRY, TOAST_ACTION_MS, TOAST_MS, UNDO } from "./feedback-const";
import { KitGlow } from "./glow";

// 操作反馈与复制分享 (#549, docs/design/ui-spec/patterns/feedback.md): 一个 toast, 一个复制按钮, 两端同名 (安卓 kit/KitFeedback.kt)。
// 页面不直接引 sonner 与剪贴板, tools/check-feedback.ts 守。

type Msg = Parameters<typeof toast.success>[0];
/** retry: 失败时带 "重试"; undo: 可撤销的成功带 "撤销"; 带别的 action (如 "去看") 时同样多留一会儿; 其余同 sonner */
export type KitToastOptions = ExternalToast & { retry?: () => unknown; undo?: () => unknown };

function opts(o?: KitToastOptions): ExternalToast {
  const { retry, undo, ...rest } = o ?? {};
  const act = retry ? { label: RETRY, onClick: () => void retry() } : undo ? { label: UNDO, onClick: () => void undo() } : undefined;
  return act ? { duration: TOAST_ACTION_MS, ...rest, action: act } : rest.action ? { duration: TOAST_ACTION_MS, ...rest } : rest;
}

/** 轻量提示: 底部居中, 2 秒自动消失, 一句话; 失败 `kitToast.error(原因, { retry })`, 可撤销 `kitToast.success("已删除", { undo })`。 */
export const kitToast = Object.assign((m: Msg, o?: KitToastOptions) => toast(m as Parameters<typeof toast>[0], opts(o)), {
  success: (m: Msg, o?: KitToastOptions) => toast.success(m, opts(o)),
  error: (m: Msg, o?: KitToastOptions) => toast.error(m, opts(o)),
  info: (m: Msg, o?: KitToastOptions) => toast.info(m, opts(o)),
  warning: (m: Msg, o?: KitToastOptions) => toast.warning(m, opts(o)),
  loading: (m: Msg, o?: KitToastOptions) => toast.loading(m, opts(o)),
  promise: toast.promise,
  custom: toast.custom,
  dismiss: toast.dismiss,
});

/** 根上放一个: 底部居中, 默认 2 秒 */
export function KitToaster() {
  return <Toaster position="bottom-center" duration={TOAST_MS} />;
}

/** 复制并提示; 菜单项里的复制用它, 按钮用 KitCopy。ok 是成功提示 (默认 "已复制"), 返回是否成功 */
export async function kitCopy(text: string, ok: string = COPIED): Promise<boolean> {
  try {
    await copyToClipboard(text);
    kitToast.success(ok);
    return true;
  } catch {
    kitToast.error(COPY_FAILED);
    return false;
  }
}

/** 分享: 浏览器支持 navigator.share 就走系统分享面板, 否则退回复制 (#549) */
export async function kitShare(data: { title?: string; text?: string; url?: string }, ok?: string): Promise<boolean> {
  const share = typeof navigator !== "undefined" ? navigator.share?.bind(navigator) : undefined;
  if (share && (!navigator.canShare || navigator.canShare(data))) {
    try {
      await share(data);
      return true;
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return false;
    }
  }
  return kitCopy([data.text, data.url].filter(Boolean).join(" "), ok);
}

// 复制框里中文词不从中间断 (#572, 同安卓 CodeBlock 的 keepCjkWords): keep-all 只在空格, 标点处换行, 放不下的长网址照 break-words 任意处断
const CopyField = ({ valueClassName, ...p }: CopyFieldProps) => <HxCopyField valueClassName={`[word-break:keep-all] ${valueClassName ?? ""}`} {...p} />;

type CopyProps = {
  /** 要复制的值; 给函数时点了才取 (如先向服务端要链接) */
  value: string | (() => string | Promise<string>);
  /** 按钮文字, 不给只有图标; 复制后 1.5 秒变 "已复制" */
  label?: string;
  /** 只读等宽框 + 右侧复制按钮 (命令, 链接, 邀请码); value 必须是字符串 */
  field?: boolean;
  /** field 时: 框上方的标签, 多行, 遮罩 */
  title?: ReactNode;
  multiline?: boolean;
  /** field 时: 等宽字体, 默认开; 中文段落关掉 */
  mono?: boolean;
  masked?: boolean;
  maskPeek?: number;
  maxHeight?: number;
  size?: "sm" | "default" | "lg";
  variant?: "ghost" | "outline" | "secondary";
  /** field 时: 点整个值也复制 (验证码, 邀请码) */
  clickToCopy?: boolean;
  /** 暂时不能复制 (如还在验证) */
  disabled?: boolean;
  className?: string;
  onCopied?: () => void;
} & { [data: `data-${string}`]: string | undefined };

/** 唯一的复制按钮: 图标 + 可选文字, 点了图标变对勾, 文字变 "已复制" 1.5 秒, 不另弹 toast, 失败才 toast 原因; field 时是只读等宽框 + 右侧复制, 复制成功时流光扫过一次, 不变边色 */
export function KitCopy({ value, label, field, title, multiline, mono, masked, maskPeek, maxHeight, clickToCopy, disabled, size = "sm", variant = "ghost", className, onCopied, ...rest }: CopyProps) {
  const [done, setDone] = useState(false);
  // 复制框复制成功时流光扫一次 (#577)
  const [glows, setGlows] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (field && typeof value === "string")
    return (
      <KitGlow trigger="once" play={glows} className="rounded-md">
        <CopyField
          label={title}
          value={value}
          multiline={multiline}
          mono={mono}
          masked={masked}
          maskPeek={maskPeek}
          maxHeight={maxHeight}
          clickToCopy={clickToCopy}
          disabled={disabled}
          showLabel={Boolean(label)}
          copyLabel={label}
          size={size}
          copiedDuration={COPIED_MS}
          className={className}
          copiedLabel={COPIED}
          onCopy={() => (setGlows((n) => n + 1), onCopied?.())}
          onCopyError={() => kitToast.error(COPY_FAILED)}
          {...rest}
        />
      </KitGlow>
    );
  const click = async () => {
    const text = typeof value === "function" ? await value() : value;
    if (!(await copyToClipboard(text).then(() => true, () => false))) return void kitToast.error(COPY_FAILED);
    setDone(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(false), COPIED_MS);
    onCopied?.();
  };
  const Icon = done ? Check : Copy;
  return (
    <Button type="button" variant={variant} size={label ? size : size === "lg" ? "icon" : "icon-sm"} aria-label={label ?? "复制"} title={label ? undefined : "复制"} data-copied={done || undefined} disabled={disabled} className={className} onClick={() => void click().catch((e) => kitToast.error(e instanceof Error ? e.message : COPY_FAILED))} {...rest}>
      <Icon className={done ? "text-sem-success" : undefined} />
      {label && (done ? COPIED : label)}
    </Button>
  );
}
