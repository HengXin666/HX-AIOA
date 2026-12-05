import { PATH_AVATAR, PATH_USERS } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_ME, MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { PeoplePicker, usePeople, type RoleOption } from "./PeoplePicker";

// ?mock=people: 找人弹层, 搜索中, 已选两人, 身份菜单打开 (#346 验收截图)
const ROLES: RoleOption<"member" | "admin">[] = [
  { value: "member", label: "成员", hint: "读写项目下所有域和群" },
  { value: "admin", label: "管理员", hint: "还能拉人, 建域, 移动群, 改设置" },
];
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const ROLE_MENU = "[data-people-role]";
const MENU_DELAY_MS = 300;

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === PATH_USERS) return { users: MOCK_USERS };
  if (path.startsWith(AVATAR_BASE)) {
    const id = decodeURIComponent(path.slice(AVATAR_BASE.length));
    return mockAvatar(id, MOCK_USERS.find((u) => u.avatar === id)?.display.slice(-1) ?? "?");
  }
  return undefined;
});

function Picker() {
  const { people, scope } = usePeople();
  const [open, setOpen] = useState(true);
  // 截图要身份菜单开着: 等人列出来后按一下菜单键
  useEffect(() => {
    if (!people.length) return;
    const t = setTimeout(() => document.querySelector(ROLE_MENU)?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })), MENU_DELAY_MS);
    return () => clearTimeout(t);
  }, [people.length]);
  if (!people.length) return null;
  return <PeoplePicker open={open} onOpenChange={setOpen} title="添加成员" people={people} scope={scope} exclude={new Set([MOCK_ME])} initialQuery="小" initialPicked={["u_xm", "u_xh"]} roles={ROLES} onDone={() => undefined} />;
}

export default function PeopleHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  return <div className="h-screen w-full bg-background">{ready && <Picker />}</div>;
}
