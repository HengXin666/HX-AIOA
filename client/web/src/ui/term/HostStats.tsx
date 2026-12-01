import { FIELD_CPU, FIELD_MEM, FIELD_RX, FIELD_TX } from "@hx-aioa/protocol";
import { ArrowDown, ArrowUp, Cpu, MemoryStick } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { resources } from "../../core/resources";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";

type Now = Partial<Record<string, number>>;
const KB = 1024;
const last = (subject: string, field: string) => resources.buffer(subject).values(field).at(-1);
const rate = (kb?: number) => (kb === undefined ? "-" : kb >= KB ? `${(kb / KB).toFixed(1)} MB/s` : `${Math.round(kb)} KB/s`);
const pct = (v?: number) => (v === undefined ? "-" : `${Math.round(v)}%`);

// 文件栏左下角 (#206): 当前标签那台主机的 CPU, 内存, 网络; 页面在看就由探针实时推 (每 2 秒); 安卓同名 (ui/term/HostStats.kt)
export function HostStats({ subject }: { subject: string }) {
  const [now, setNow] = useState<Now>({});
  useEffect(() => {
    const read = () => setNow({ [FIELD_CPU]: last(subject, FIELD_CPU), [FIELD_MEM]: last(subject, FIELD_MEM), [FIELD_RX]: last(subject, FIELD_RX), [FIELD_TX]: last(subject, FIELD_TX) });
    read();
    return resources.buffer(subject).changed.on(read);
  }, [subject]);
  return (
    <div className="flex shrink-0 items-center gap-3 border-t px-3 py-1.5 font-mono text-xs text-muted-foreground tabular-nums">
      <Stat tip="CPU 占用" icon={<Cpu className="size-3" />} text={pct(now[FIELD_CPU])} />
      <Stat tip="内存占用" icon={<MemoryStick className="size-3" />} text={pct(now[FIELD_MEM])} />
      <Stat tip="下行" icon={<ArrowDown className="size-3" />} text={rate(now[FIELD_RX])} />
      <Stat tip="上行" icon={<ArrowUp className="size-3" />} text={rate(now[FIELD_TX])} />
    </div>
  );
}

function Stat({ tip, icon, text }: { tip: string; icon: ReactNode; text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="flex items-center gap-1 whitespace-nowrap">
          {icon}
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">{tip}</TooltipContent>
    </Tooltip>
  );
}
