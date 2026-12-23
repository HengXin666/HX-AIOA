import { Label } from "@hx/ui/ui/label";
import { afterError, type TodoPriority } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { Textarea } from "@hx/ui/ui/textarea";
import { TreeSelect } from "@hx/ui/ui/tree-select";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { chats, titleOf } from "../../core/chats";
import { storeOf, type TodoDraft } from "../../core/todos";
import { DEFAULT_REMIND, EVERY_UNITS, localTz, PRIO_LABEL, PRIOS, REMIND_OPTIONS, remindText, STATE_LABEL, STATES } from "./model";
import { finished } from "./tree";
import { KitChips, KitSegment, KitOverlay } from "../kit";

const pad = (n: number) => String(n).padStart(2, "0");
// <input type="datetime-local"> 用本地时间字符串
const toLocal = (ms?: number) => {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const DAY = 86_400_000;
const EVENING_HOUR = 21;
const MORNING_HOUR = 9;
const WEEK_DAYS = 7;
const MAX_EVERY = 99;

/** 截止快捷: 今晚, 明早, 下周一早上 (都按本地时间)。 */
function quickDue(kind: "tonight" | "tomorrow" | "monday", now = new Date()): number {
  const d = new Date(now);
  d.setSeconds(0, 0);
  if (kind === "tonight") d.setHours(EVENING_HOUR, 0);
  else if (kind === "tomorrow") d.setTime(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, MORNING_HOUR).getTime());
  else d.setTime(new Date(d.getFullYear(), d.getMonth(), d.getDate() + (((8 - d.getDay()) % WEEK_DAYS) || WEEK_DAYS), MORNING_HOUR).getTime());
  return d.getTime() < now.getTime() ? d.getTime() + DAY : d.getTime();
}
const QUICK = [
  ["tonight", "今晚"],
  ["tomorrow", "明早"],
  ["monday", "下周一"],
] as const;

/** 新建 / 编辑待办 (对照安卓 TodoEdit): 标题, 说明, 状态, 优先级, 前置 (#1100), 分区, 截止 (快捷 + 日期时间), 提醒, 手机响铃, 周期, 重点。 */
export function TodoEdit({ draft, fresh, areas, onClose }: { draft: TodoDraft; fresh: boolean; areas: string[]; onClose: () => void }) {
  const [d, setD] = useState<TodoDraft>(draft);
  const set = <K extends keyof TodoDraft>(k: K, v: TodoDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  // 第一次设截止时默认提前 15 分钟提醒; 去掉截止时提醒和周期一起去掉 (服务端要求先有截止)
  const setDue = (due?: number) => setD((x) => (due === undefined ? { ...x, due: undefined, remind: undefined, alarm: undefined, every: undefined } : { ...x, due, remind: x.due === undefined ? (x.remind ?? DEFAULT_REMIND) : x.remind }));
  // 前置只能选同群没结束的待办 (不含自己); 已结束或已删的前置不在选项里, 原样留着
  const same = storeOf(d).all().filter((t) => t.channel === d.channel);
  const options = useMemo(() => same.filter((t) => t.id !== d.id && !finished(t)).map((t) => ({ id: t.id, label: t.title, trailing: <span className="text-xs text-muted-foreground">{STATE_LABEL[t.state]}</span> })), [same, d.id]);
  const shown = (d.after ?? []).filter((id) => options.some((o) => o.id === id));
  const setAfter = (ids: string[]) => {
    const kept = (d.after ?? []).filter((id) => !options.some((o) => o.id === id));
    const after = [...new Set([...ids, ...kept])];
    set("after", after.length ? after : undefined);
  };
  const afterErr = d.after?.length ? afterError(same, d.id, d.after) : null;
  const save = () => {
    if (afterErr) return;
    void storeOf(d).save({ ...d, title: d.title.trim(), note: d.note?.trim() || undefined }, fresh);
    onClose();
  };
  const group = chats.meta(d.channel);
  const parent = d.parent ? storeOf(d).find(d.channel, d.parent) : undefined;
  return (
    <KitOverlay
      open
      onClose={onClose}
      title={fresh ? (parent ? "新建子项" : "新建待办") : "编辑待办"}
      description={<>在 {group ? titleOf(group) : d.channel} {parent ? `, ${parent.title} 下面` : ""}</>}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
        <Field label="标题">
          <Input autoFocus value={d.title} onChange={(e) => set("title", e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && d.title.trim() && save()} />
        </Field>
        <Field label="说明">
          <Textarea rows={3} value={d.note ?? ""} onChange={(e) => set("note", e.target.value)} />
        </Field>
        <Field label="状态">
          <KitSegment label="状态" value={d.state === "dropped" ? "done" : d.state} onChange={(v) => set("state", v)} options={STATES.map((s) => ({ value: s, label: STATE_LABEL[s] }))} />
        </Field>
        <Field label="优先级">
          <KitSegment label="优先级" value={String(d.prio)} onChange={(v) => set("prio", Number(v) as TodoPriority)} options={PRIOS.map((p) => ({ value: String(p), label: PRIO_LABEL[p] }))} />
        </Field>
        <Field label="前置" description="这些做完才轮到它, 之前它不进 接下来" error={afterErr ?? undefined}>
          <TreeSelect multiple nodes={options} value={shown} onChange={setAfter} placeholder={options.length ? "不等谁, 现在就能做" : "本群没有别的未完成待办"} disabled={!options.length} clearable maxTags={2} aria-label="前置" />
        </Field>
        <Field label="分区">
          <div className="flex flex-wrap gap-1">
            <KitChips label="分区" all="不分区" value={d.area && areas.includes(d.area) ? d.area : null} onChange={(v) => set("area", v ?? undefined)} options={areas.map((a) => ({ value: a, label: a }))} />
            <Input size="sm" className="w-28" placeholder="自定义" value={d.area && !areas.includes(d.area) ? d.area : ""} onChange={(e) => set("area", e.target.value || undefined)} />
          </div>
        </Field>
        <Field label="截止">
          <div className="flex flex-wrap items-center gap-1">
            {QUICK.map(([k, label]) => (
              <Button key={k} size="xs" variant="ghost" onClick={() => setDue(quickDue(k))}>
                {label}
              </Button>
            ))}
            <Input type="datetime-local" size="sm" className="w-52" value={toLocal(d.due)} onChange={(e) => setDue(e.target.value ? new Date(e.target.value).getTime() : undefined)} />
            {d.due !== undefined && (
              <Button size="icon-xs" variant="ghost" aria-label="去掉截止" onClick={() => setDue(undefined)}>
                <X />
              </Button>
            )}
          </div>
        </Field>
        {d.due !== undefined && (
          <>
            <Field label="提醒" description="到点在群里发一条提醒, 浏览器开了通知也会弹">
              <KitSegment label="提醒" value={d.remind === undefined ? "off" : String(d.remind)} onChange={(v) => set("remind", v === "off" ? undefined : Number(v))} options={[{ value: "off", label: "不提醒" }, ...REMIND_OPTIONS.map((m) => ({ value: String(m), label: remindText(m).replace("提醒", "") }))]} />
            </Field>
            {d.remind !== undefined && (
              <Label className="flex items-center justify-between text-sm text-foreground">
                手机响铃 (安卓上按闹钟响)
                <Switch size="sm" checked={Boolean(d.alarm)} onCheckedChange={(v) => set("alarm", v || undefined)} />
              </Label>
            )}
            <Field label="周期" description="完成后自动排到下一期">
              <div className="flex flex-wrap items-center gap-1">
                <Button size="xs" variant={d.every ? "ghost" : "secondary"} onClick={() => set("every", undefined)}>
                  不重复
                </Button>
                <span className="text-sm text-muted-foreground">每</span>
                <Input
                  type="number"
                  size="sm"
                  min={1}
                  max={MAX_EVERY}
                  className="w-16"
                  value={d.every?.n ?? ""}
                  placeholder="1"
                  onChange={(e) => {
                    const n = Math.min(MAX_EVERY, Math.max(1, Number(e.target.value) || 1));
                    set("every", { unit: d.every?.unit ?? "day", n, tz: localTz() });
                  }}
                />
                <KitSegment
                  label="周期单位"
                  value={d.every?.unit ?? null}
                  options={EVERY_UNITS.map(([u, label]) => ({ value: u, label }))}
                  onChange={(u) => set("every", { unit: u, n: d.every?.n ?? 1, tz: localTz(), ...(d.every?.day && (u === "month" || u === "year") ? { day: d.every.day } : {}) })}
                />
              </div>
            </Field>
          </>
        )}
        <Label className="flex items-center justify-between text-sm text-foreground">
          重点 (上总览)
          <Switch size="sm" checked={Boolean(d.star)} onCheckedChange={(v) => set("star", v || undefined)} />
        </Label>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="ghost" onClick={onClose}>
          取消
        </Button>
        <Button className="ml-auto" disabled={!d.title.trim() || Boolean(afterErr)} onClick={save}>
          保存
        </Button>
      </div>
    </KitOverlay>
  );
}
