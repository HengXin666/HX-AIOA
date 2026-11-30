import { PATH_USER_PROFILE, type UserProfile } from "@hx-aioa/protocol";
import { CODE_NOT_FOUND, ERR_NO_RESOURCE, GET } from "./constants";
import { ROOM, type Route, route } from "./core";
import { githubOf, githubOn } from "./github/gate";
import { accountOf } from "./github/me-api";
import { fail, json } from "./http";

// #189: 个人信息页; 目前挂 GitHub 摘要, 以后的块 (博客, 状态) 也放这里
export const PROFILE_ROUTES: Route[] = [
  route(GET, PATH_USER_PROFILE, ROOM, async (c) => {
    const me = accountOf(c);
    if (!me) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
    const ref = decodeURIComponent(c.params[0] ?? "");
    const u = c.core.users.get(ref) ?? c.core.users.find(ref);
    if (!u) return fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
    const github = githubOn(c.core, u.id) ? await githubOf(c.core).profile(u.id) : null;
    const body: UserProfile = {
      user: { id: u.id, name: u.name, display: u.display, role: u.role, created: u.created, ...(u.avatar ? { avatar: u.avatar } : {}) },
      github,
      self: u.id === me,
    };
    return json(body);
  }),
];
