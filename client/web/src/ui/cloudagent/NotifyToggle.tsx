import { Button } from "@hx/ui/ui/button";
import { Bell, BellOff } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { caRegistry, caRegistryNotify } from "../../core/ca-registry";
import { err } from "./util";

// 后台提醒开关 (对照安卓 CloudAgentChat "提醒已开 / 已关"): 按接入存, 开着时这一轮做完由云端回调推通知; 读不到状态时不显示
export function NotifyToggle({ gateway }: { gateway: string }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setOn(null);
    void caRegistry().then(
      (list) => live && setOn(Boolean(list.find((g) => g.id === gateway)?.notify)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [gateway]);
  if (on === null) return null;
  const flip = () => {
    setBusy(true);
    void caRegistryNotify(gateway, !on)
      .then((r) => {
        setOn(r.enabled);
        kitToast.success(r.enabled ? "提醒已开, 这一轮做完推通知" : "提醒已关");
      }, err)
      .finally(() => setBusy(false));
  };
  const label = on ? "后台提醒已开, 点击关闭" : "后台提醒已关, 点击打开";
  return (
    <Button size="icon-sm" variant="ghost" aria-label={label} title={label} aria-pressed={on} disabled={busy} onClick={flip}>
      {on ? <Bell /> : <BellOff />}
    </Button>
  );
}
