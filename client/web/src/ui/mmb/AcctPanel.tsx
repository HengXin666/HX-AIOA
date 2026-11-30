import { MMB_EVERY_DEFAULT, MMB_EVERY_HOURS, type MmbAcct, type MmbAcctState } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { useState } from "react";
import { toast } from "sonner";
import { sendMmbCode, setMmbEvery, verifyMmbCode } from "../../core/mmb";
import { errText } from "../me/parts";
import { clock, inTime, MINUTE, MUTED, useClock } from "./model";

const ACCT_LABEL: Record<MmbAcctState, string> = { ok: "已登录", need_profile: "缺设备资料", need_login: "要重新登录", code_sent: "验证码已发", paused: "限流暂停", budget: "今日额度用完" };
const ACCT_DOT = { ok: "success", need_profile: "destructive", need_login: "destructive", code_sent: "info", paused: "warning", budget: "muted" } as const;
const PHONE_RE = /^1\d{10}$/;
const CODE_RE = /^\d{4,6}$/;

/** 本账号的慢慢买登录状态, 手机号验证码登录, 今日额度与每项间隔; 登录只调插件自己的接口。 */
export function AcctPanel({ acct, every }: { acct: MmbAcct | null; every?: number }) {
  const now = useClock(MINUTE);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const state = acct?.state ?? "need_login";
  const wantLogin = state === "need_login" || state === "code_sent";
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Badge variant="outline" dot={ACCT_DOT[state]}>
          慢慢买 {ACCT_LABEL[state]}
        </Badge>
        {acct?.phone && <span className={MUTED}>{acct.phone}</span>}
        {acct && (
          <span className={`tabular-nums ${MUTED}`}>
            今日 {acct.used} / {acct.cap} 次
          </span>
        )}
        {acct?.until !== undefined && acct.until > now && (
          <span className={`tabular-nums ${MUTED}`}>
            {clock(acct.until)} 恢复 ({inTime(acct.until, now)})
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className={MUTED}>每项间隔</span>
          <Select value={String(every ?? MMB_EVERY_DEFAULT)} onValueChange={(v) => void run(() => setMmbEvery(Number(v)), "间隔已保存, 下一项起生效")}>
            <SelectTrigger size="sm" className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MMB_EVERY_HOURS.map((h) => (
                <SelectItem key={h} value={String(h)}>
                  {h} 小时
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {acct?.err && <p className="break-all text-xs text-destructive">{acct.err}</p>}
      {wantLogin && (
        <div className="flex flex-wrap items-center gap-2">
          <Input className="w-40" inputMode="numeric" placeholder="慢慢买手机号" value={phone} onChange={(e) => setPhone(e.target.value.trim())} />
          <Button size="sm" variant="outline" disabled={busy || !PHONE_RE.test(phone)} onClick={() => void run(() => sendMmbCode(phone), "验证码已发送")}>
            发验证码
          </Button>
          <Input className="w-28" inputMode="numeric" placeholder="验证码" value={code} onChange={(e) => setCode(e.target.value.trim())} />
          <Button size="sm" disabled={busy || !CODE_RE.test(code)} onClick={() => void run(() => verifyMmbCode(code), "已登录")}>
            登录
          </Button>
        </div>
      )}
    </div>
  );
}
