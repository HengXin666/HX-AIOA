import { useEffect, useMemo, useState } from "react";
import { loadProfile } from "../../core/account";
import { currentUser } from "../../core/auth";
import type { Person } from "../kit";
import { usePeople } from "../people/use-people";

// 成员行的名字与头像: 先查能选的人 (管理员是全部账号, 普通账号是单聊对象), 查不到再按账号取一次资料, 结果记在本页
const fetched = new Map<string, Promise<Person | null>>();
const profileOf = (uid: string) => {
  let p = fetched.get(uid);
  if (!p) {
    p = loadProfile(uid).then(
      (r) => ({ id: uid, name: r.user.display || r.user.name, handle: r.user.name, ...(r.user.avatar ? { avatar: r.user.avatar } : {}) }),
      () => null,
    );
    fetched.set(uid, p);
  }
  return p;
};

export function usePeopleIndex(ids: readonly string[]): { people: Person[]; scope: ReturnType<typeof usePeople>["scope"]; personOf: (uid: string) => Person } {
  const { people, scope } = usePeople();
  const [extra, setExtra] = useState<ReadonlyMap<string, Person>>(new Map());
  const known = useMemo(() => {
    const me = currentUser();
    const m = new Map(people.map((p) => [p.id, p]));
    if (me) m.set(me.id, { id: me.id, name: me.display || me.name, handle: me.name, ...(me.avatar ? { avatar: me.avatar } : {}) });
    return m;
  }, [people]);
  const missing = ids.filter((id) => !known.has(id) && !extra.has(id)).join();
  useEffect(() => {
    if (!missing) return;
    let live = true;
    void Promise.all(missing.split(",").map(profileOf)).then((got) => {
      if (!live) return;
      setExtra((prev) => {
        const next = new Map(prev);
        for (const p of got) if (p) next.set(p.id, p);
        return next;
      });
    });
    return () => {
      live = false;
    };
  }, [missing]);
  const personOf = (uid: string): Person => known.get(uid) ?? extra.get(uid) ?? { id: uid, name: uid };
  return { people, scope, personOf };
}
