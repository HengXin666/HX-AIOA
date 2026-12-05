import type { ProjectView } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { chats, titleOf } from "../../core/chats";
import { moveTargets, placeLabel, projectChats } from "./admin-model";
import { moveChat } from "./api";
import { errText } from "./parts";

// 移动群 (#348): 先选本项目的群, 再选本项目的域或不放进域; 只在本项目里挪, 列表只读这个项目自己的 chats
const NONE = "";
const keyOf = (domain?: string) => domain ?? NONE;

export function MoveChats({ project, open, onOpenChange }: { project: ProjectView; open: boolean; onOpenChange: (open: boolean) => void }) {
  const snap = useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
  const list = useMemo(() => projectChats(project), [project]);
  const targets = useMemo(() => moveTargets(project), [project]);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState(keyOf(targets[0]?.domain));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setPicked(new Set());
    setTarget(keyOf(targets[0]?.domain));
    setErr("");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const titles = useMemo(() => new Map(snap.chats.map((c) => [c.channel, titleOf(c)])), [snap]);
  const titleFor = (channel: string, fallback?: string) => titles.get(channel) ?? fallback ?? channel;
  const q = query.trim().toLowerCase();
  const shown = list.filter((c) => !q || titleFor(c.channel, c.title).toLowerCase().includes(q));
  const targetLabel = targets.find((t) => keyOf(t.domain) === target)?.label ?? "";
  const toggle = (ch: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(ch)) next.add(ch);
      return next;
    });

  const move = async () => {
    setBusy(true);
    setErr("");
    try {
      for (const ch of picked) await moveChat(ch, project.id, target || undefined);
      onOpenChange(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>移动群</DialogTitle>
          <DialogDescription>只在 {project.name} 里挪, 先选群, 再选放到哪个域</DialogDescription>
        </DialogHeader>
        <Command shouldFilter={false} className="rounded-md border">
          <CommandInput value={query} onValueChange={setQuery} placeholder="搜索群名" />
          <CommandList className="max-h-72">
            <CommandEmpty>{list.length ? "没有找到这个群" : "这个项目还没有群"}</CommandEmpty>
            <CommandGroup>
              {shown.map((c) => (
                <CommandItem key={c.channel} value={c.channel} onSelect={() => toggle(c.channel)} className="gap-3">
                  <Checkbox checked={picked.has(c.channel)} tabIndex={-1} aria-hidden />
                  <span className="truncate">{titleFor(c.channel, c.title)}</span>
                  <span className="ml-auto truncate text-xs text-muted-foreground">{placeLabel(project, c)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {err && <p className="text-xs text-destructive">{err}</p>}
        <DialogFooter className="items-center sm:justify-between">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" data-move-target="">
                移到: {targetLabel}
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel>{project.name} 里的位置</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={target} onValueChange={setTarget}>
                {targets.map((t) => (
                  <DropdownMenuRadioItem key={keyOf(t.domain)} value={keyOf(t.domain)}>
                    {t.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" disabled={!picked.size || busy} onClick={() => void move()}>
            {picked.size ? `移动 ${picked.size} 个群` : "移动"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
