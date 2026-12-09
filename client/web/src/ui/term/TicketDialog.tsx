import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { termTabs } from "../../term/tabs";
import { KitOverlay } from "../kit";
import type { HostOpt } from "./TabStrip";

// 第三道门: 每次打开终端都要主账号密码换一张 60 秒的票据 (接回已开的会话不用); Docker 页 (#206) 同一张票据, what 换标题
export function TicketDialog({ host, onClose, onOk, what = "终端" }: { host: HostOpt | null; onClose: () => void; onOk: (h: HostOpt) => void; what?: string }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPw("");
    setErr("");
  }, [host]);
  const submit = async () => {
    if (!host || !pw) return;
    setBusy(true);
    setErr("");
    try {
      await termTabs.ticket(host.subject, pw);
      onOk(host);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitOverlay
      open={!!host}
      onClose={onClose}
      size="sm"
      title={
        <span className="flex items-center gap-2">
          <ShieldCheck className="size-4" />
          打开 {host?.name} 的{what}
        </span>
      }
      description="输入主账号密码。断线或刷新页面后会自动接回, 不用再输。"
      onSubmit={() => void submit()}
      action={{ label: "打开", disabled: !pw || busy }}
    >
      <Field error={err || undefined}>
        <Input autoFocus type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="密码" placeholder="密码" />
      </Field>
    </KitOverlay>
  );
}
