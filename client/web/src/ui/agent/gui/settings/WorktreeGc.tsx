import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { useEffect, useState } from "react";
import { kitToast } from "../../../kit/feedback";
import { conn } from "../../../../agentgui/conns";
import type { Settings } from "../../../../agentgui/types";
import { KitRow, KitRowGroup } from "../../../kit";
import { Section } from "./Row";

type Item = { sid: string; title: string; branch: string; base: string; clean: boolean; reason: string; removed?: boolean };
const DEFAULT_DAYS = 7;
const DAYS_MIN = 1;
const DAYS_MAX = 90;

// 照 t3code worktree 清理: 开了之后探针每小时删掉 "会话闲了 n 天, 分支已并进基分支, 没有没提交改动" 的 worktree 与分支 (会话留着)
export function WorktreeGc({ host, settings }: { host: string; settings: Settings | null }) {
  const c = conn(host);
  const on = settings?.worktreeCleanup === "merged";
  const days = settings?.worktreeIdleDays ?? DEFAULT_DAYS;
  const [dayText, setDayText] = useState(String(days));
  useEffect(() => setDayText(String(days)), [days]);
  const [list, setList] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Settings>) =>
    void c
      .hx<Settings>("settings/set", p)
      .then((s) => c.setSettings(s))
      .catch((e: Error) => kitToast.error(e.message));
  const sweep = async (now: boolean) => {
    setBusy(true);
    try {
      const r = await c.hx<{ list: Item[] }>("worktree/sweep", now ? { now: true } : { dry: true });
      setList(r.list);
      if (now) kitToast.success(`清掉 ${r.list.filter((x) => x.removed).length} 个 worktree`);
    } catch (e) {
      kitToast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const saveDays = () => {
    const n = Number(dayText);
    if (Number.isInteger(n) && n >= DAYS_MIN && n <= DAYS_MAX && n !== days) set({ worktreeIdleDays: n });
    else setDayText(String(days));
  };
  const ready = list?.filter((x) => x.clean) ?? [];
  return (
    <Section title="worktree 自动清理" sub="会话本身不删, 只删它的 worktree 目录与分支; 有没提交改动或分支没合并的一律不动">
      <KitRowGroup inset={false}>
        <KitRow title="自动清理已合并的 worktree" sub="探针每小时检查一次" actions={<Switch aria-label="自动清理已合并的 worktree" checked={on} onCheckedChange={(v) => set({ worktreeCleanup: v ? "merged" : "off" })} />} />
        <KitRow
          title="会话闲了多少天后"
          sub={`${DAYS_MIN} ~ ${DAYS_MAX} 天`}
          actions={<Input aria-label="闲置天数" inputMode="numeric" value={dayText} onChange={(e) => setDayText(e.target.value.replace(/\D/g, ""))} onBlur={saveDays} onKeyDown={(e) => e.key === "Enter" && saveDays()} className="h-8 w-20 text-right" />}
        />
      </KitRowGroup>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void sweep(false)}>
          看看会清哪些
        </Button>
        {list && ready.length > 0 && (
          <Button size="sm" disabled={busy} onClick={() => void sweep(true)}>
            现在清理 {ready.length} 个
          </Button>
        )}
      </div>
      {list && (
        <ul className="flex flex-col gap-1 text-xs" aria-label="worktree 清理结果">
          {list.length === 0 && <li className="text-muted-foreground">没有 worktree 会话</li>}
          {list.map((x) => (
            <li key={x.sid} className="flex min-w-0 items-center gap-2">
              <span className={`shrink-0 ${x.removed ? "text-success" : x.clean ? "text-info" : "text-muted-foreground"}`}>{x.removed ? "已清" : x.clean ? "可清" : "保留"}</span>
              <span className="min-w-0 truncate">{x.title}</span>
              <span className="shrink-0 font-mono text-muted-foreground">{x.branch}</span>
              {x.reason && <span className="ml-auto shrink-0 text-muted-foreground">{x.reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
