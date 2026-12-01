import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Bug, ChevronDown, FlaskConical, Hammer, ListChecks, Pencil, Play, Plus, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { useConn } from "../../../agentgui/hooks";
import { takeSetup, useScripts, type Script, type ScriptIcon } from "../../../agentgui/scripts";
import { ScriptEditor } from "./ScriptEditor";

const GLYPH: Record<ScriptIcon, typeof Play> = { play: Play, test: FlaskConical, build: Hammer, lint: ListChecks, debug: Bug, setup: Wrench };
const STORAGE_LAST = "aioa.ag.scriptLast.";
const BTN = "h-8 gap-1.5 px-2.5 text-[13px]";

export function ScriptGlyph({ icon, className }: { icon: ScriptIcon; className?: string }) {
  const I = GLYPH[icon] ?? Play;
  return <I className={className} />;
}

// 照 t3code ProjectScriptsControl: 顶栏 "▶ 上次跑的脚本" + 下拉 (全部脚本, 编辑); 没有脚本时是 "添加脚本"
export function ScriptsControl({ host, sid, narrow, onRun }: { host: string; sid: string; narrow: boolean; onRun: (s: Script) => void }) {
  const c = useConn(host);
  const on = c.state === "ready" && Boolean(c.caps?.scripts);
  const { data, save } = useScripts(c.c, sid, on);
  const [edit, setEdit] = useState(false);
  // 刚建的 worktree 会话: 标了 setup 的脚本连起来在一个终端里跑一次 (照 t3code runOnWorktreeCreate)
  useEffect(() => {
    if (!data || !takeSetup(host, sid)) return;
    const setup = data.scripts.filter((s) => s.setup);
    if (setup.length) onRun({ id: "setup", name: "setup", icon: "setup", cmd: setup.map((s) => s.cmd).join(" && ") });
  }, [data, host, sid, onRun]);
  if (!on || !data) return null;
  const list = data.scripts;
  const lastKey = STORAGE_LAST + data.project;
  const primary = list.find((s) => s.id === localStorage.getItem(lastKey)) ?? list[0];
  const run = (s: Script) => {
    localStorage.setItem(lastKey, s.id);
    onRun(s);
  };
  const editor = <ScriptEditor open={edit} onOpenChange={setEdit} data={data} onSave={save} />;
  if (!primary)
    return (
      <>
        <Button variant="outline" size="sm" className={BTN} aria-label="添加项目脚本" title="添加项目脚本 (测试, 构建, 启动…)" onClick={() => setEdit(true)}>
          <Plus />
          {!narrow && "脚本"}
        </Button>
        {editor}
      </>
    );
  return (
    <>
      <div className="flex shrink-0 items-center" role="group" aria-label="项目脚本">
        <Button variant="outline" size="sm" className={`${BTN} rounded-r-none border-r-0`} title={`运行: ${primary.cmd}`} aria-label={`运行 ${primary.name}`} onClick={() => run(primary)}>
          <ScriptGlyph icon={primary.icon} />
          {/* 顶栏挤: 宽屏才写脚本名, 其余只留图标 (悬停看命令) */}
          {!narrow && <span className="hidden max-w-28 truncate 2xl:inline">{primary.name}</span>}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 rounded-l-none px-1.5" aria-label="全部项目脚本">
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">在终端里运行</DropdownMenuLabel>
            {list.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => run(s)} title={s.cmd}>
                <ScriptGlyph icon={s.icon} />
                <span className="truncate">{s.name}</span>
                <span className="ml-auto max-w-32 truncate pl-3 font-mono text-[11px] text-muted-foreground">{s.cmd}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setEdit(true)}>
              <Pencil />
              编辑脚本…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {editor}
    </>
  );
}
