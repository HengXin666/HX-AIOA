import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail } from "../http";
import type { ActionFn } from "../plugins/sdk/types";
import { ownerData } from "../plugins/who";
import { body, list, mailSvc, mailsOf, remove, slim } from "./api";
import type { MailService } from "./service";

// 邮件给 Agent 的动作 (#1912): 复用邮件页的同一套处理, 邮件归部署主人, 权限见 ownerData (写只给主人本人)
type Args = Record<string, unknown>;
const LIST_KEYS = ["limit", "vendor", "account", "category", "before", "q"];

function gate(c: ReqCtx, write: boolean): void {
  if (!ownerData(c, write)) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
}

/** 处理函数回的 Response 换成 JSON 结果; 非 2xx 抛 ApiFail, 文字照原样。 */
async function out(res: Response): Promise<unknown> {
  const v = (await res.json()) as { error?: string; code?: string };
  if (!res.ok) throw new ApiFail(res.status, v.code ?? CODE_NOT_FOUND, v.error ?? "邮件请求失败");
  return v;
}

const withId = (c: ReqCtx, a: Args): ReqCtx => {
  if (typeof a.id !== "string" || !a.id) throw new ApiFail(400, CODE_BAD_REQUEST, "缺少入参 id");
  return { ...c, params: [encodeURIComponent(a.id)] };
};

export const MAIL_ACTIONS: Record<string, ActionFn<MailService>> = {
  list: async (_s, _u, a, c) => {
    gate(c, false);
    const url = new URL(c.url);
    url.search = "";
    for (const k of LIST_KEYS) if (a[k] !== undefined && a[k] !== null) url.searchParams.set(k, String(a[k]));
    return out(await list({ ...c, url }));
  },
  facets: async (_s, _u, _a, c) => (gate(c, false), mailSvc(c).facets()),
  read: async (_s, _u, a, c) => {
    gate(c, false);
    const one = withId(c, a);
    const [ev] = await mailsOf(one, [a.id as string]);
    if (!ev) throw new ApiFail(404, CODE_NOT_FOUND, "邮件不存在");
    // 短信没有另存的完整正文, 摘要里就是全文
    const full = await body(one);
    return full.ok ? { mail: slim(ev), ...((await full.json()) as object) } : { mail: slim(ev) };
  },
  remove: async (_s, _u, a, c) => (gate(c, true), out(await remove(withId(c, a)))),
};
