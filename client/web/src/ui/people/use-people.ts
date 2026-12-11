import type { ChatMeta, UserPublic } from "@hx-aioa/protocol";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { listUsers } from "../../core/account";
import { currentUser } from "../../core/auth";
import { chats } from "../../core/chats";
import type { PeopleScope, Person } from "../kit";

// 找人选择器 KitPeoplePicker 的数据 (#346): 能选的人
const ADMIN_ROLES: ReadonlySet<string> = new Set(["owner", "admin"]);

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
