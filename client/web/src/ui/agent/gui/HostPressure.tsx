import { Alert, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Gauge } from "lucide-react";
import { useEffect, useState } from "react";
import { useConn } from "../../../agentgui/hooks";

// 照 t3code SidebarHostPressureWarning: 主机 CPU 或内存吃紧时, 左栏底部出一条提醒 (Agent 会变慢, 构建可能被杀)
export type HostLoad = { cpu: number; load1: number; cpus: number; mem: number; memTotal: number };
const POLL_MS = 30_000;
export const CPU_HOT = 0.9;
export const MEM_HOT = 0.92;
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** 吃紧的说明; 不吃紧返回空 */
export function pressureText(l: HostLoad): string {
  const hot = [l.cpu >= CPU_HOT && `CPU ${pct(l.cpu)}`, l.mem >= MEM_HOT && `内存 ${pct(l.mem)}`].filter(Boolean);
  return hot.join(", ");
}

export function HostPressure({ host }: { host: string }) {
  const c = useConn(host);
  const on = c.state === "ready" && Boolean(c.caps?.load);
  const [load, setLoad] = useState<HostLoad | null>(null);
  useEffect(() => {
    if (!on) return setLoad(null);
    let live = true;
    const tick = () => void c.c.hx<HostLoad>("host/load").then((r) => live && setLoad(r), () => undefined);
    tick();
    const t = setInterval(tick, POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [on, c.c]);
  const hot = load ? pressureText(load) : "";
  if (!hot) return null;
  return (
    <Alert variant="warning" className="mx-2 mb-1 w-auto py-2 text-xs" role="status" aria-label="主机负载高">
      <Gauge />
      <AlertTitle className="text-xs">主机负载高</AlertTitle>
      <AlertDescription className="text-xs">
        {hot} · {load!.cpus} 核负载 {load!.load1.toFixed(1)}。Agent 可能变慢, 构建可能被系统杀掉。
      </AlertDescription>
    </Alert>
  );
}
