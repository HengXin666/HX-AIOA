import type { ProjectRole } from "@hx-aioa/protocol";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PeoplePicker } from "../people/PeoplePicker";
import { PersonAvatar } from "../people/PersonAvatar";
import { labelOf, memberActions, type Choice, type Member } from "./admin-model";
import { errText, MoreMenu, SettingsGroup } from "./parts";
import { usePeopleIndex } from "./names";
import { KitRow } from "../kit";

// 成员组 (项目与工作区共用): 加号打开找人弹层并选身份, 行尾 ⋯ 切身份或移出 (确认框); 服务端的 403 / 409 交给 onError 写在页里
export type MemberApi = {
  list: () => Promise<Member[]>;
  add: (uid: string, role: ProjectRole) => Promise<Member[]>;
  setRole: (uid: string, role: ProjectRole) => Promise<Member[]>;
  remove: (uid: string) => Promise<Member[]>;
};

type Props = { title: string; roles: readonly Choice<ProjectRole>[]; api: MemberApi; removable: boolean; pickerTitle: string; removeNote: string; onError: (text: string) => void };

export function MemberGroup({ title, roles, api, removable, pickerTitle, removeNote, onError }: Props) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const ids = useMemo(() => (members ?? []).map((m) => m.member), [members]);
  const { people, scope, personOf } = usePeopleIndex(ids);
  const run = useCallback(
    async (p: Promise<Member[]>) => {
      try {
        setMembers(await p);
        onError("");
      } catch (e) {
        onError(errText(e));
      }
    },
    [onError],
  );
  useEffect(() => void run(api.list()), [api, run]);
  const inside = useMemo(() => new Set(ids), [ids]);

  // 一个一个加: 有人加不进 (如账号停用) 时停下, 原因留在弹层里
  const add = async (uids: string[], role: ProjectRole | undefined) => {
    let last: Member[] | null = null;
    for (const uid of uids) last = await api.add(uid, role ?? roles[0]!.value);
    if (last) setMembers(last);
    onError("");
  };

  return (
    <SettingsGroup title={title} icon={<Users />} count={members?.length} add={{ label: "添加成员", onClick: () => setPicking(true) }}>
      {!members && <KitRow size="sm" lines={1} title="加载中" dim />}
      {members?.map((m) => {
        const p = personOf(m.member);
        const items = memberActions(m.role, roles, removable).map((a) => ({
          label: a.label,
          danger: a.kind === "remove",
          onSelect: () => (a.kind === "remove" ? setRemoving(m) : void run(api.setRole(m.member, a.role))),
        }));
        return <KitRow size="sm" lines={1} key={m.member} media={<PersonAvatar uid={m.member} avatar={p.avatar} name={p.name} size="sm" />} title={p.name} sub={p.handle ? `@${p.handle}` : undefined} value={<span className="text-xs text-muted-foreground">{labelOf(roles, m.role)}</span>} actions={<MoreMenu items={items} />} />;
      })}
      <PeoplePicker open={picking} onOpenChange={setPicking} title={pickerTitle} people={people} scope={scope} exclude={inside} roles={roles} onDone={add} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`移出 ${removing ? personOf(removing.member).name : ""}?`}
        description={removeNote}
        confirmLabel="移出"
        tone="destructive"
        onConfirm={async () => {
          if (removing) setMembers(await api.remove(removing.member));
          onError("");
        }}
      />
    </SettingsGroup>
  );
}
