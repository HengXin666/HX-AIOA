import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { AlertTriangle } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { activeRules, COMMAND_LABEL, conflictsFor, DEFAULT_KEYBINDINGS, keyFromEvent, ruleId, type Command, type Rule } from "../../../../agentgui/keybindings";
import { agPrefs, useAgPrefs } from "../../../../agentgui/prefs";
import { KitConfirm } from "../../../kit";
import { Keys } from "../Keys";
import { Section } from "./Row";

// 键位 (同 t3code KeybindingsSettings): 列出全部快捷键, 点 改键 后按下新组合, 和同时生效的键撞了就标出来; 改动存本机 prefs.keys
const label = (c: Command): string => (c.startsWith("thread.jump.") ? `跳到第 ${c.slice("thread.jump.".length)} 个会话` : (COMMAND_LABEL[c] ?? c));
const WHEN_ZH: Record<string, string> = { inSession: "会话里", "!inSession": "会话外", terminalFocus: "终端里", "!terminalFocus": "终端外", composerFocus: "输入框里", turnRunning: "运行中", editableFocus: "输入中" };
const whenText = (w?: string): string => (w ? w.split("&&").map((p) => WHEN_ZH[p.trim()] ?? p.trim()).join(" · ") : "");
// 分组 (同 t3code KEYBINDING_GROUPS 的思路, 按本端命令)
const GROUPS: { title: string; test: (c: Command) => boolean }[] = [
  { title: "跳到会话", test: (c) => c.startsWith("thread.jump.") },
  { title: "会话与输入框", test: (c) => /^(composer|turn|queue|modelPicker|chat\.find|diff|filePicker|projectSearch|terminal|rightPanel)/.test(c) },
  { title: "导航", test: () => true },
];
const groupOf = (c: Command) => GROUPS.findIndex((g) => g.test(c));
// 显示顺序: 导航, 会话与输入框, 跳到会话
const GROUP_ORDER = [2, 1, 0];

function Row({ base, over, rules, onEdit, editing }: { base: Rule; over: string | undefined; rules: Rule[]; onEdit: (id: string | null) => void; editing: boolean }) {
  const id = ruleId(base);
  const key = over ?? base.key;
  const conflicts = conflictsFor(rules, id, key, base.when);
  const rec = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (editing) rec.current?.focus();
  }, [editing]);
  const capture = (e: KeyboardEvent) => {
    if (e.key === "Tab") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) return onEdit(null);
    const k = keyFromEvent(e.nativeEvent);
    if (!k) return;
    agPrefs.setKey(id, k === base.key ? undefined : k);
    onEdit(null);
  };
  return (
    <li className="group flex items-center gap-3 py-2 text-sm" data-key-row={id}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-foreground">{label(base.command)}</span>
          {over !== undefined && <Badge variant="secondary">已改</Badge>}
        </div>
        {(base.when || conflicts.length > 0) && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {base.when && <span>{whenText(base.when)}</span>}
            {conflicts.length > 0 && (
              <span className="inline-flex items-center gap-1 text-warning">
                <AlertTriangle className="size-3" />
                和 {conflicts.map(label).join(", ")} 冲突
              </span>
            )}
          </div>
        )}
      </div>
      {editing ? (
        <button ref={rec} type="button" data-key-capture onKeyDown={capture} onBlur={() => onEdit(null)} className="h-7 min-w-36 rounded-md border border-brand px-2 text-xs text-brand outline-none ring-2 ring-brand/30">
          按下新组合, Esc 取消
        </button>
      ) : key ? (
        <button type="button" title="点击改键" onClick={() => onEdit(id)} className="rounded-md px-1 py-0.5 hover:bg-muted">
          <Keys k={key} />
        </button>
      ) : (
        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => onEdit(id)}>
          未设置
        </Button>
      )}
      <div className="flex w-36 justify-end gap-1">
        {!editing && (
          <Button size="sm" variant="ghost" onClick={() => onEdit(id)}>
            改键
          </Button>
        )}
        {over !== undefined ? (
          <Button size="sm" variant="ghost" onClick={() => agPrefs.setKey(id, undefined)}>
            恢复
          </Button>
        ) : (
          key && (
            <Button size="sm" variant="ghost" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => agPrefs.setKey(id, "")}>
              取消
            </Button>
          )
        )}
      </div>
    </li>
  );
}

export function KeybindingsPanel() {
  const p = useAgPrefs();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const rules = activeRules();
  const over = p.keys ?? {};
  const changed = Object.keys(over).length;
  const shown = DEFAULT_KEYBINDINGS.filter((r) => !q.trim() || label(r.command).includes(q.trim()) || (over[ruleId(r)] ?? r.key).includes(q.trim().toLowerCase()));
  return (
    <Section title="快捷键" sub="点按键或 改键, 再按下新组合; 至少带 Ctrl / ⌘ / Alt 之一, 免得吃掉打字。只存在这台设备上。">
      <div className="flex items-center gap-2">
        <Input className="h-8 flex-1" placeholder="按命令名或按键筛选" value={q} onChange={(e) => setQ(e.target.value)} aria-label="筛选快捷键" />
        <KitConfirm
          trigger={
            <Button size="sm" variant="outline" disabled={!changed}>
              全部恢复默认{changed ? ` (${changed})` : ""}
            </Button>
          }
          title="恢复全部快捷键?"
          description={`改过的 ${changed} 个快捷键回到默认。`}
          action="恢复"
          onConfirm={() => agPrefs.resetKeys()}
        />
      </div>
      {GROUP_ORDER.map((gi) => {
        const g = GROUPS[gi];
        const rows = shown.filter((r) => groupOf(r.command) === gi);
        if (!g || !rows.length) return null;
        return (
          <div key={g.title}>
            <div className="mb-1 text-xs font-medium text-muted-foreground">{g.title}</div>
            <ul className="divide-y rounded-lg border px-3">
              {rows.map((r) => (
                <Row key={ruleId(r)} base={r} over={over[ruleId(r)]} rules={rules} editing={editing === ruleId(r)} onEdit={setEditing} />
              ))}
            </ul>
          </div>
        );
      })}
      {!shown.length && <p className="text-sm text-muted-foreground">没有匹配的快捷键</p>}
    </Section>
  );
}
