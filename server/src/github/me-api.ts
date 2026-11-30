import { type GithubBindInput, PATH_ME_GITHUB } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, DELETE, ERR_FORBIDDEN, GET, PUT } from "../constants";
import { type ReqCtx, ROOM, type Route, route } from "../core";
import { fail, json, readJson } from "../http";
import { githubOf } from "./gate";
import { GithubAuthFail, checkToken } from "./profile-fetch";

// 经典令牌 ghp_ 40 位, 细粒度 github_pat_ 约 93 位; 只挡明显填错的
const TOKEN_RE = /^[\w-]{20,255}$/;

/** 请求方的账号 id: 主人 (含旧 AUTH_TOKEN) 与成员; 纯 key 没有账号。 */
export function accountOf(c: ReqCtx): string | null {
  if (c.who.owner) return c.who.user?.id ?? c.core.users.ownerId();
  return c.who.member?.user.id ?? null;
}

const noAccount = () => fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);

async function bind(c: ReqCtx, uid: string): Promise<Response> {
  const body = (await readJson(c.req)) as GithubBindInput | undefined;
  const svc = githubOf(c.core);
  if (typeof body?.token === "string") {
    const token = body.token.trim();
    if (!TOKEN_RE.test(token)) return fail(400, "令牌格式不对, 请粘贴 GitHub 的 Personal access token");
    try {
      const { login, scopes } = await checkToken(token);
      return json(await svc.bindToken(uid, token, login, scopes));
    } catch (e) {
      if (e instanceof GithubAuthFail) return fail(400, e.message);
      throw e;
    }
  }
  if (typeof body?.show === "boolean") {
    if (!svc.secrets.binding(uid).set) return fail(400, "还没绑定 GitHub 令牌");
    return json(svc.setShow(uid, body.show));
  }
  return fail(400, "需要 token 或 show");
}

export const ME_GITHUB_ROUTES: Route[] = [
  route(GET, PATH_ME_GITHUB, ROOM, (c) => {
    const uid = accountOf(c);
    return uid ? json(githubOf(c.core).secrets.binding(uid)) : noAccount();
  }),
  route(PUT, PATH_ME_GITHUB, ROOM, async (c) => {
    const uid = accountOf(c);
    return uid ? bind(c, uid) : noAccount();
  }),
  route(DELETE, PATH_ME_GITHUB, ROOM, async (c) => {
    const uid = accountOf(c);
    if (!uid) return noAccount();
    await githubOf(c.core).unbind(uid);
    return json(githubOf(c.core).secrets.binding(uid));
  }),
];
