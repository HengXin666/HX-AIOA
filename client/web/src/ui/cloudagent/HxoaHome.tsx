import { HXOA_HOME_SINCE, hxoaAtLeast, hxoaHomeChoices, hxoaHomeDefault, hxoaParentDir, type HxoaState, type HxoaWorkspace } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Plus } from "lucide-react";
import { useState } from "react";
import { kitToast } from "../kit/feedback";
import * as hx from "../../core/hxoa";
import { MUTED } from "../pview/ViewList";

// Select 的值不能是空串: NO_HOME 表示 "不关联", NEW_HOME 表示 "新建一个"
const NO_HOME = "-";
const NEW_HOME = "+";
const NAME_RE = /^(?!\.{1,2}$)[^/\\\0]{1,40}$/;
const errOf = (e: unknown) => kitToast.error(e instanceof Error ? e.message : String(e));

/** 一句话说明这个工作区的 home 库状态, 给只看不改的地方用 (如云 Agent 的本机工作区)。 */
export function hxoaHomeNote(w: HxoaWorkspace, all: HxoaWorkspace[]): string {
  const usedBy = all.filter((x) => x.home === w.id);
  if (usedBy.length) return `这是 ${usedBy.map((x) => x.name).join(", ")} 的 home 库`;
  const home = w.home ? all.find((x) => x.id === w.home) : undefined;
  return home ? `连接提示同时带上 home 库 ${home.name} 的登录` : "";
}

/**
 * 关联 home 库 (hxoa 2.9.0+, 云 Agent 的本机工作区用; 2.10.0+ 只能选登记过的 home 库): 版本不够时说明怎么升; 被人当 home 库时说明是谁在用;
 * 否则从可选的工作区里挑一个, 不关联, 或在同级目录新建一个并关联 (只有一个工作区时也能配)。
 */
export function HxoaHomePick({ conn, w, state, onChanged, compact = false }: { conn: string; w: HxoaWorkspace; state: HxoaState; onChanged: () => void; compact?: boolean }) {
  const [making, setMaking] = useState(false);
  const [name, setName] = useState(() => hxoaHomeDefault(w));
  const [busy, setBusy] = useState(false);
  if (!hxoaAtLeast(state.server, HXOA_HOME_SINCE)) return <p className={MUTED}>关联 home 库需要 hxoa {HXOA_HOME_SINCE}+, 在 hxoa 面板一键升级后可用。</p>;
  const { usedBy, choices } = hxoaHomeChoices(state.workspaces, w.id, state.server);
  if (usedBy.length) return <p className={MUTED}>是 {usedBy.map((x) => x.name).join(", ")} 的 home 库; 它们的连接在这里自动配了同名令牌。</p>;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      kitToast.success(ok);
      setMaking(false);
      onChanged();
    } catch (e) {
      errOf(e);
    } finally {
      setBusy(false);
    }
  };
  const pick = (v: string) => {
    if (v === NEW_HOME) return setMaking(true);
    const home = v === NO_HOME ? "" : v;
    if (home !== (w.home ?? "")) void run(() => hx.hxoaPatchWs(conn, w.id, { home }), home ? "已关联 home 库" : "已取消关联");
  };
  const make = () => void run(() => hx.hxoaNewHome(conn, w.id, name.trim()), `已新建并关联 home 库 ${name.trim()}`);
  const desc = compact ? undefined : "共享的架构说明, 接口契约放 home 库; 关联后这里每个连接的连接提示同时带上 home 库登录。";
  return (
    <Field label="关联 home 库" description={desc}>
      <Select value={w.home || NO_HOME} onValueChange={pick} disabled={busy}>
        <SelectTrigger size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_HOME}>不关联</SelectItem>
          {choices.map((x) => (
            <SelectItem key={x.id} value={x.id}>
              {x.name}
            </SelectItem>
          ))}
          {!w.home && <SelectItem value={NEW_HOME}>新建 home 库...</SelectItem>}
        </SelectContent>
      </Select>
      {making && (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-2">
            <Input size="sm" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="文件夹名" />
            <Button size="sm" disabled={busy || !NAME_RE.test(name.trim())} onClick={make}>
              <Plus />
              新建并关联
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMaking(false)}>
              取消
            </Button>
          </div>
          <p className={`font-mono break-all ${MUTED}`}>
            {hxoaParentDir(w.path)}/{name.trim() || "..."} (已有同名文件夹就直接用)
          </p>
        </div>
      )}
    </Field>
  );
}
