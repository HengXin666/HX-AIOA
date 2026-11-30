import { PATH_CHAT_AGENT, type ChatAgent } from "@hx-aioa/protocol";
import { Input } from "@hx/ui/ui/input";
import { Label } from "@hx/ui/ui/label";
import { Switch } from "@hx/ui/ui/switch";
import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, fill } from "../../../core/auth";
import { chats, titleOf } from "../../../core/chats";

// 名字停手这么久就保存 (失焦, 回车立即保存)
const NAME_IDLE_MS = 700;
type Save = { state: "idle" | "saving" | "saved" | "failed"; msg?: string };

/** 每一项改了就存 (#201), 没有 "保存" 按钮; 状态在右上角。 */
export function useAutoSave(channel: string, keyId: string) {
  const [save, setSave] = useState<Save>({ state: "idle" });
  const patch = async (p: Partial<Pick<ChatAgent, "name" | "reads" | "autoMajor">>) => {
    setSave({ state: "saving" });
    try {
      await api(fill(PATH_CHAT_AGENT, channel, keyId), { method: "PATCH", body: JSON.stringify(p) });
      setSave({ state: "saved" });
    } catch (e) {
      setSave({ state: "failed", msg: e instanceof Error ? e.message : String(e) });
    }
  };
  return { save, patch };
}

export function SaveState({ save }: { save: Save }) {
  if (save.state === "idle") return <span className="text-xs text-muted-foreground">改动自动保存</span>;
  if (save.state === "saving")
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <LoaderCircle className="size-3 motion-safe:animate-spin" />
        正在保存
      </span>
    );
  if (save.state === "saved")
    return (
      <span className="flex items-center gap-1 text-xs text-success">
        <Check className="size-3" />
        已保存
      </span>
    );
  return (
    <span className="flex items-center gap-1 text-xs text-destructive" title={save.msg}>
      <CircleAlert className="size-3" />
      保存失败: {save.msg}
    </span>
  );
}

function NameField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const focused = useRef(false);
  // 别的设备改了名字: 没在输入时跟上
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  const commit = (v: string) => {
    clearTimeout(timer.current);
    const t = v.trim();
    if (t && t !== value) onSave(t);
  };
  return (
    <Input
      value={draft}
      maxLength={64}
      aria-label="名字"
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        commit(draft);
        if (!draft.trim()) setDraft(value);
      }}
      onKeyDown={(e) => e.key === "Enter" && commit(draft)}
      onChange={(e) => {
        const v = e.target.value;
        setDraft(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(v), NAME_IDLE_MS);
      }}
    />
  );
}

function Line({ k, children, sub }: { k: string; children: ReactNode; sub?: string }) {
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-3">
      <span className="w-24 shrink-0 pt-1.5 text-sm text-muted-foreground">{k}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {children}
        {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
      </div>
    </div>
  );
}

/** 基本设置: 名字, 可读的群, 大更新自动执行 (实时保存); 接法, 插件只读。 */
export function AgentBasics({ channel, a, patch }: { channel: string; a: ChatAgent; patch: (p: Partial<Pick<ChatAgent, "name" | "reads" | "autoMajor">>) => void }) {
  const others = chats.ordered().filter((c) => c.channel !== channel && c.view !== "mail");
  const rooms = [{ channel, title: "本群" }, ...others.map((c) => ({ channel: c.channel, title: titleOf(c) }))];
  const [reads, setReads] = useState(a.reads);
  useEffect(() => setReads(a.reads), [a.reads]);
  const toggle = (ch: string, on: boolean) => {
    const next = on ? [...reads, ch] : reads.filter((x) => x !== ch);
    setReads(next);
    patch({ reads: next });
  };
  return (
    <div className="flex flex-col divide-y divide-border/60 rounded-xl border border-border bg-card/40">
      <Line k="名字" sub="就是它在群里发言的名字; 改名后它下次拉指令时自动换上。">
        <NameField value={a.name} onSave={(name) => patch({ name })} />
      </Line>
      <Line k="可读的群" sub="它总能往本群发消息; 打开的群它才读得到。本群一般要开, 不然它看不到你说的话。改了马上生效, 密钥不变。">
        <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto rounded-md border border-border p-2">
          {rooms.map((c) => (
            <Label key={c.channel} className="flex items-center gap-2 text-sm font-normal">
              <Switch size="sm" checked={reads.includes(c.channel)} onCheckedChange={(v) => toggle(c.channel, v)} />
              <span className="truncate">{c.title}</span>
            </Label>
          ))}
        </div>
      </Line>
      <Line k="接法">
        <span className="pt-1.5 text-sm text-foreground">{a.mode === "push" ? "仅推送 (用它自己的定时跑, 按你的回话调整推送)" : "完整接入"}</span>
      </Line>
      {a.plugin && (
        <Line k="插件">
          <span className="pt-1.5 text-sm text-foreground">{a.plugin}</span>
        </Line>
      )}
      <Line k="大更新" sub={`开着时遇到大版本自己运行 hxaioa update (只装官方 release 并校验 sha256); 关着时等你在群里回 "同意更新"。拨动马上生效, 不用重发接入语。`}>
        <Label className="flex items-center gap-2 pt-1 text-sm font-normal">
          <Switch checked={Boolean(a.autoMajor)} onCheckedChange={(v) => patch({ autoMajor: v })} />
          自动执行
        </Label>
      </Line>
    </div>
  );
}
