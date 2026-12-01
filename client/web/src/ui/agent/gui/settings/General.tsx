import { Button } from "@hx/ui/ui/button";
import { RadioGroup, RadioGroupCard } from "@hx/ui/ui/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { useState } from "react";
import { toast } from "sonner";
import { STORAGE_AG_MOCK as STORAGE_MOCK } from "../../../../agentgui/constants";
import { conn } from "../../../../agentgui/conns";
import { agPrefs, useAgPrefs } from "../../../../agentgui/prefs";
import type { Settings, WatchPush } from "../../../../agentgui/types";
import { Section } from "./Row";

// 常规: 左栏排序 (存本机), 电脑前看着时手机 (存主机), 开发用模拟主机
const WATCH: { value: WatchPush; title: string; desc: string }[] = [
  { value: "quiet", title: "静默推送", desc: "手机只进收件箱, 无声无震动; 60 秒没人答再正常推一次" },
  { value: "none", title: "不推", desc: "电脑前看着时手机什么都不收" },
  { value: "normal", title: "正常推送", desc: "照常有声推送" },
];

const SORTS = [
  { value: "recent", title: "最新的在前", desc: "有新动静的会话排到最上面 (拖过的按拖的顺序)" },
  { value: "stable", title: "稳定排序", desc: "按创建时间排, 不因为有新消息跳动; 拖过的按拖的顺序" },
] as const;

export function SortSection() {
  const p = useAgPrefs();
  return (
    <Section title="左栏" sub="同级会话怎么排; 置顶的总在最前">
      <RadioGroup value={p.sort ?? "recent"} onValueChange={(v) => agPrefs.setSort(v as "recent" | "stable")}>
        {SORTS.map((w) => (
          <RadioGroupCard key={w.value} value={w.value} title={w.title} description={w.desc} />
        ))}
      </RadioGroup>
    </Section>
  );
}

// 自动归档 (t3code 按不活跃天数归档): 超过 n 天没动静的会话收进 "显示归档", 置顶与在跑的不算; 只在这台设备
const AUTO_DAYS = [0, 3, 7, 14, 30];
export function AutoArchive() {
  const p = useAgPrefs();
  return (
    <Section title="自动归档" sub="多少天没有动静的会话自动收进归档 (左栏底部 显示归档 可看); 置顶与在跑的不算">
      <ToggleGroup type="single" variant="outline" size="sm" value={String(p.autoArchiveDays ?? 0)} onValueChange={(v) => v && agPrefs.setAutoArchive(Number(v) || undefined)} aria-label="自动归档天数" className="self-start">
        {AUTO_DAYS.map((d) => (
          <ToggleGroupItem key={d} value={String(d)} className="px-3">
            {d ? `${d} 天` : "关"}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Section>
  );
}

export function Watch({ host, settings }: { host: string; settings: Settings | null }) {
  const c = conn(host);
  const set = (v: string) =>
    void c
      .hx<Settings>("settings/set", { watchPush: v })
      .then((s) => c.setSettings(s))
      .catch((e: Error) => toast.error(e.message));
  return (
    <Section title="电脑前看着时手机" sub="有页面在前台看着这个会话时, 审批请求怎么推到手机">
      <RadioGroup value={settings?.watchPush ?? "quiet"} onValueChange={set}>
        {WATCH.map((w) => (
          <RadioGroupCard key={w.value} value={w.value} title={w.title} description={w.desc} />
        ))}
      </RadioGroup>
    </Section>
  );
}

export function DevMock() {
  const [on, setOn] = useState(localStorage.getItem(STORAGE_MOCK) === "1");
  return (
    <Section title="开发: 模拟主机" sub="只在 vite dev 下出现; 内存里的模拟探针, 刷新页面生效">
      <Button
        variant="outline"
        onClick={() => {
          localStorage.setItem(STORAGE_MOCK, on ? "0" : "1");
          setOn(!on);
          location.reload();
        }}
      >
        {on ? "关掉模拟主机" : "打开模拟主机"}
      </Button>
    </Section>
  );
}
