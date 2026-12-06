import type { ChatMeta, UserPublic } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { listUsers } from "../../core/account";
import { currentUser } from "../../core/auth";
import { chats } from "../../core/chats";
import { PersonAvatar } from "./PersonAvatar";

// 找人弹层 (#346): 全员名称搜索, 真头像, 多选, 选完给身份菜单; 项目成员 (W2) 与外接令牌 "指定成员" (W4) 共用
export type Person = { id: string; name: string; handle?: string; avatar?: string };
export type RoleOption<R extends string> = { value: R; label: string; hint?: string };
// all: 管理员, 能搜全部账号; dm: 普通账号, 只能搜到单聊过的人
export type PeopleScope = "all" | "dm";

const ADMIN_ROLES: ReadonlySet<string> = new Set(["owner", "admin"]);

/** 按名字或用户名过滤, 不分大小写; 空查询给全部; 保持原顺序。 */
export function filterPeople<P extends Person>(people: readonly P[], query: string): P[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...people];
  return people.filter((p) => p.name.toLowerCase().includes(q) || (p.handle ?? "").toLowerCase().includes(q));
}

const fromUser = (u: UserPublic): Person => ({ id: u.id, name: u.display || u.name, handle: u.name, ...(u.avatar ? { avatar: u.avatar } : {}) });
const fromDm = (c: ChatMeta): Person[] => (c.kind === "dm" && c.peer ? [{ id: c.peer, name: c.title || c.peer, ...(c.avatar ? { avatar: c.avatar } : {}) }] : []);
const byName = (a: Person, b: Person) => a.name.localeCompare(b.name);

/** 能选的人: 管理员走 GET /users (只列启用的), 普通账号只有单聊对象; 都不含自己。 */
export function usePeople(): { people: Person[]; scope: PeopleScope; loading: boolean } {
  const me = currentUser();
  const scope: PeopleScope = me && ADMIN_ROLES.has(me.role) ? "all" : "dm";
  const snap = useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
  const [users, setUsers] = useState<UserPublic[] | null>(null);
  useEffect(() => {
    if (scope !== "all") return;
    let live = true;
    void listUsers().then(
      (u) => live && setUsers(u),
      () => live && setUsers([]),
    );
    return () => {
      live = false;
    };
  }, [scope]);
  const people = useMemo(() => {
    const all = scope === "all" ? (users ?? []).filter((u) => u.status === "active").map(fromUser) : snap.chats.flatMap(fromDm);
    return all.filter((p) => p.id !== me?.id).sort(byName);
  }, [scope, users, snap, me?.id]);
  return { people, scope, loading: scope === "all" && users === null };
}

type Props<R extends string> = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  people: readonly Person[];
  scope?: PeopleScope;
  // 已在里面的人, 不列
  exclude?: ReadonlySet<string>;
  initialPicked?: readonly string[];
  initialQuery?: string;
  // 第一项是默认身份; 不给就没有身份菜单
  roles?: readonly RoleOption<R>[];
  confirmText?: (count: number) => string;
  // 抛错时留在弹层里显示原因
  onDone: (ids: string[], role: R | undefined) => Promise<void> | void;
};

const defaultConfirm = (n: number) => (n ? `添加 ${n} 人` : "添加");

export function PeoplePicker<R extends string>({ open, onOpenChange, title, people, scope = "all", exclude, initialPicked = [], initialQuery = "", roles, confirmText = defaultConfirm, onDone }: Props<R>) {
  const [query, setQuery] = useState(initialQuery);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(initialPicked));
  const [role, setRole] = useState<R | undefined>(roles?.[0]?.value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // 每次打开从初值开始
  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setPicked(new Set(initialPicked));
    setErr("");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const pool = useMemo(() => people.filter((p) => !exclude?.has(p.id)), [people, exclude]);
  const shown = useMemo(() => filterPeople(pool, query), [pool, query]);
  const roleLabel = roles?.find((r) => r.value === role)?.label ?? "";

  const toggle = (id: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const done = async () => {
    setBusy(true);
    setErr("");
    try {
      await onDone([...picked], role);
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{scope === "dm" ? "只能搜到单聊过的人" : "按名字或用户名搜索全部成员"}</DialogDescription>
        </DialogHeader>
        <Command shouldFilter={false} className="rounded-md border">
          <CommandInput value={query} onValueChange={setQuery} placeholder="搜索名字或用户名" />
          <CommandList className="max-h-80">
            <CommandEmpty>没有找到这个人</CommandEmpty>
            <CommandGroup>
              {shown.map((p) => (
                <CommandItem key={p.id} value={p.id} onSelect={() => toggle(p.id)} className="gap-3">
                  <Checkbox checked={picked.has(p.id)} tabIndex={-1} aria-hidden />
                  <PersonAvatar uid={p.id} avatar={p.avatar} name={p.name} size="sm" />
                  <span className="truncate">{p.name}</span>
                  {p.handle && <span className="ml-auto truncate text-xs text-muted-foreground">@{p.handle}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {err && <p className="text-xs text-destructive">{err}</p>}
        <DialogFooter className="items-center sm:justify-between">
          {roles?.length ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" data-people-role="">
                  身份: {roleLabel}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuLabel>加入后的身份</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={role} onValueChange={(v) => setRole(v as R)}>
                  {roles.map((r) => (
                    <DropdownMenuRadioItem key={r.value} value={r.value} className="flex-col items-start gap-0.5">
                      <span>{r.label}</span>
                      {r.hint && <span className="text-xs text-muted-foreground">{r.hint}</span>}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="text-xs text-muted-foreground">已选 {picked.size} 人</span>
          )}
          <Button size="sm" disabled={!picked.size || busy} onClick={() => void done()}>
            {confirmText(picked.size)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
