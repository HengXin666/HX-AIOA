import { MAPPING_TOKEN_EXPIRES, OTHER_PRODUCT, hxoaLabelOf, type CtxGrant, type PromptId, type TokenAgentKind } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT } from "../constants";
import type { GrantAdvices } from "../ctx/grant-points";
import { seal, unseal } from "../gh/crypto";
import { ApiFail } from "../http";
import { say } from "../prompts/book";
import { grantPlace } from "./mapping-api";
import type { HxoaHub } from "./plugin";

const ERR_KIND = "只有用户触发的云 Agent 经映射接入工作区; 本地 Agent 本来就在本机目录里";
const ERR_NO_MAPPING = "这里没有工作区映射, 先在项目, 域或群的设置里建一条";
const NOT_FOUND = 404;
const LOGIN_PROMPT: PromptId = "agent-setup-hxoa";
// 本地 Agent 本来就在本机目录里, 只拿外接令牌
const MAPPED_KIND: TokenAgentKind = "cloud-user";
// Agent 名可带空格与中文 (Hark 2), hxoad 的身份名不收: 换成它认的写法, 一个字不剩用产品名, 都没有才叫 agent; 重名由 issueToken 加后缀
const labelOf = (g: CtxGrant) => hxoaLabelOf(g.name, hxoaLabelOf(g.product === OTHER_PRODUCT ? "" : (g.product ?? "")));

/** 收回一条关联的连接令牌; 没收回成 (hxoad 离线, 管理令牌失效) 记进待删, 等群信息工作区段读到在线时补删 (P4 的机制)。 */
async function dropLinked(hub: HxoaHub, link: { conn: string; tok: string; owner: string }): Promise<boolean> {
  try {
    await hub.of(link.owner).deleteToken(link.conn, link.tok);
    return false;
  } catch (e) {
    if (e instanceof ApiFail && e.status === NOT_FOUND) return false;
    hub.mappings.markUnrevoked(link.conn, link.tok, link.owner);
    return true;
  }
}

/** 一条授权 = 外接令牌 + hxoa 连接令牌 (#612 P7, 设计第 5, 6 节): 颁发时一起建, 吊销时一起收, 网页指引里一起给。 */
export const GRANT_ASPECTS: GrantAdvices<HxoaHub> = {
  // 只认要了 workspace 的请求, 其余原样交给下一层; 先找映射再落外接令牌, 建连接令牌失败就收回外接令牌, 不留半条
  "agent.grant.issue": async (hub, jp, next, ctx) => {
    const x = jp.input;
    if (!x.workspace) return next();
    if (x.req.kind !== MAPPED_KIND) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_KIND);
    const core = ctx.core();
    const place = grantPlace(core, x.req.scope);
    const m = place ? hub.mappings.resolve(place)?.mapping : undefined;
    if (!m) throw new ApiFail(409, CODE_CONFLICT, ERR_NO_MAPPING);
    const out = await next({ ...x, req: { ...x.req, ttlMs: MAPPING_TOKEN_EXPIRES - x.now } });
    let issued;
    try {
      issued = await hub.of(m.owner).issueToken(m.conn, m.ws, labelOf(out.grant));
    } catch (e) {
      if (core.ctx.store.revoke(out.grant.uid, out.grant.id)) core.ctx.revoked(out.grant.id);
      throw e;
    }
    hub.mappings.link({ grant: out.grant.id, conn: m.conn, tok: issued.id }, m.owner);
    hub.mappings.saveLogin(out.grant.id, { base: issued.base, sealed: await seal(out.token, issued.secret) }, m.owner);
    hub.status.drop(m);
    return { ...out, workspace: { tok: issued.id } };
  },
  "agent.grant.revoke": async (hub, jp, next) => {
    const out = await next();
    const link = hub.mappings.linkByGrant(jp.input.grant.id);
    if (!link) return out;
    const pending = await dropLinked(hub, link);
    hub.mappings.unlink(link.grant);
    hub.mappings.endSession(link.grant, Date.now());
    return pending ? { ...out, pending } : out;
  },
  // 密钥用外接令牌明文解; 解不开 (令牌对不上) 就不给这一段
  "agent.grant.login": async (hub, jp, next, ctx) => {
    const out = await next();
    const l = hub.mappings.loginOf(jp.input.grant.id);
    const secret = l ? await unseal(jp.input.token, l.sealed).catch(() => null) : null;
    if (!l || !secret) return out;
    return { logins: [...out.logins, say(ctx.core().prompts, LOGIN_PROMPT, { name: jp.input.grant.name, hxoaBase: l.base, hxoaToken: secret })], vars: { ...out.vars, hxoaBase: l.base, hxoaToken: secret } };
  },
};
