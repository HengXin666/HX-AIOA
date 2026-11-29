import type { MailInfo } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Copy, Hourglass, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Message } from "../../../core/chats";
import { markMailSeen } from "../../../core/mail";
import { MailAvatar } from "./MailAvatar";

// 最新验证码 (#177, 参考 HX-Email 的验证码提取与 "等新验证码"): 有效期内 (没写有效期就 15 分钟内) 最新的一封验证码信大字显示,
// 点一下复制; "等新验证码" 后最多等 2 分钟, 新码一到自动复制 (原码之外的才算新的, 和 HX-Email 的 waitForFreshCode 同一个意思)
const FRESH_MS = 15 * 60_000;
const WAIT_MS = 2 * 60_000;
const TICK_MS = 1000;
const MINUTE = 60_000;

export const otpOf = (m: Message): string | undefined => {
  const mail = (m.kind === "event" ? m.data.mail : undefined) as MailInfo | undefined;
  return mail?.otp?.code ?? mail?.code;
};
const mailOf = (m: Message) => (m.kind === "event" ? (m.data.mail as MailInfo | undefined) : undefined);

async function copy(code: string, ok: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(code);
    toast.success(ok);
  } catch {
    // 页面不在前台时浏览器不让写剪贴板, 给个按钮补一下
    toast(`新验证码 ${code}`, { action: { label: "复制", onClick: () => void navigator.clipboard.writeText(code) } });
  }
}

export function LatestOtp({ latest }: { latest: Message | null }) {
  const [now, setNow] = useState(Date.now);
  const [wait, setWait] = useState<{ since: number; base?: string } | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  const code = latest ? otpOf(latest) : undefined;
  // 等新码: 来了一封和原码不同的就复制并停止
  useEffect(() => {
    if (!wait || !latest || !code) return;
    if (latest.ts > wait.since && code !== wait.base) {
      void copy(code, `新验证码 ${code} 已复制`);
      markMailSeen(latest.id);
      setWait(null);
    }
  }, [latest, code, wait]);
  useEffect(() => {
    if (wait && now - wait.since > WAIT_MS) {
      setWait(null);
      toast("2 分钟内没等到新验证码");
    }
  }, [now, wait]);

  const mail = latest ? mailOf(latest) : undefined;
  const until = mail?.otp?.expiresAt;
  const alive = latest && code && (until ? until > now : now - latest.ts < FRESH_MS);
  if (!alive && !wait) {
    return (
      <div className="px-3 pb-2">
        <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setWait({ since: Date.now(), base: code })}>
          <Hourglass />
          等新验证码
        </Button>
      </div>
    );
  }
  const ago = latest ? Math.max(0, Math.floor((now - latest.ts) / MINUTE)) : 0;
  return (
    <div className="aioa-drop mx-3 mb-2 flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 p-3">
      {alive && latest && mail ? (
        <>
          <MailAvatar addr={mail.from} label={mail.name || mail.vendor || mail.from} size="sm" />
          <button
            type="button"
            className="min-w-0 flex-1 text-left"
            title="点一下复制"
            onClick={() => {
              void copy(code!, "验证码已复制");
              markMailSeen(latest.id);
            }}
          >
            <span className="block truncate text-xs text-muted-foreground">{mail.name || mail.vendor} 的验证码</span>
            <span className="block font-mono text-2xl font-semibold tracking-[0.25em] text-foreground">{code}</span>
            <span className="block text-xs text-muted-foreground">
              {ago < 1 ? "刚刚收到" : `${ago} 分钟前收到`}
              {until ? ` · ${Math.ceil((until - now) / MINUTE)} 分钟内有效` : " · 点一下复制"}
            </span>
          </button>
        </>
      ) : (
        <span className="flex-1 text-sm text-muted-foreground">正在等新验证码, 到了自动复制...</span>
      )}
      <div className="flex flex-col items-end gap-1">
        {alive && (
          <Button size="icon-sm" variant="ghost" aria-label="复制验证码" onClick={() => void copy(code!, "验证码已复制")}>
            <Copy />
          </Button>
        )}
        {wait ? (
          <Button size="xs" variant="ghost" onClick={() => setWait(null)}>
            <X />
            {Math.max(0, Math.ceil((WAIT_MS - (now - wait.since)) / TICK_MS))} 秒
          </Button>
        ) : (
          <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setWait({ since: Date.now(), base: code })}>
            <Hourglass />
            等新的
          </Button>
        )}
      </div>
    </div>
  );
}
