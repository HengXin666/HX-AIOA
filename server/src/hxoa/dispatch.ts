import { PROGRESS_HARK_GROUP, hasBind, sessionViaOf, type CtxGrant, type EventInput, type PromptId, type ProgressCard } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { refOf } from "../chat";
import type { Core } from "../core";
import { dispatchSession, issueRead, sessionTarget, type GrantAdvices, type GrantPoints } from "../ctx/grant-points";
import { ctxSource } from "../ctx/mention";
import { say } from "../prompts/book";
import { openCard } from "./cards";
import { mappingAllowed, roomMapping, sameWorkspace } from "./mapping-api";
import type { HxoaHub } from "./plugin";

type In = GrantPoints["workspace.dispatch"]["in"];
const DISPATCH: PromptId = "agent-dispatch";
const SESSION = "workspace.agent.session";
const ERR_SENT = "派活没发出去: ";
const denied = (name: string) => `只有接入 ${name} 的人或本群工作区映射的主人能给它派活, 这次没有派出去。`;

/** 被拒时 Agent 在群里回一句, 引用那句 @。 */
async function reply(core: Core, g: CtxGrant, x: In, text: string): Promise<void> {
  const input = messageInput({ text }) as EventInput;
  input.channel = x.channel;
  const ref = core.store.bySeq(x.seq);
  if (ref) input.reply = refOf(ref);
  await core.pipeline.fromInput(input, { source: await ctxSource(core, g, x.channel) });
}

/** 初始化提示里的服务地址: 登记 hxoad 推送时用的地址, 没登记过用最近一次读群工作区的地址。 */
function baseOf(hub: HxoaHub, conn: string): string {
  const url = hub.push.get(conn)?.url;
  return url ? new URL(url).origin : hub.origin;
}

/** 派活 (经切点 agent.session.dispatch, P12): 第一次给网关接入的先经 agent.session.target 找它在哪; 发失败卡片照出, 标需要你看。 */
async function send(core: Core, hub: HxoaHub, conn: string, x: In, card: ProgressCard): Promise<ProgressCard> {
  const g = x.grant;
  const text = say(core.prompts, DISPATCH, { name: g.name, issue: String(x.issue), title: card.title ?? "", url: card.url ?? "", note: x.text });
  try {
    const first = !hub.mappings.session(g.id) && sessionViaOf(g.product, g.target) === "gateway";
    const target = first ? (await sessionTarget(core, { grant: g })).target : undefined;
    await dispatchSession(core, { grant: g, by: x.by, text, mode: x.mode, ...(target ? { target } : {}), base: baseOf(hub, conn), now: x.now });
    return card;
  } catch (e) {
    return { ...card, state: "blocked", blocker: ERR_SENT + (e instanceof Error ? e.message : String(e)) };
  }
}

/**
 * 切点 workspace.dispatch 上 hxoa 插件的一层 (#612 P11): 只接经映射接入, 且本群映射的正是它授权范围所在的那个工作区的令牌;
 * 颁发人或映射主人才能派 (同 P12), 别人 @ 时回一句不送达; Hark 这类手动产品回一句不接; 派出去后开一张进度卡。
 */
export const DISPATCH_ASPECTS: GrantAdvices<HxoaHub> = {
  "workspace.dispatch": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const core = ctx.core();
    const hit = roomMapping(core, hub, x.channel);
    // 进度卡跟它在本群映射里的第一把连接令牌; 本群映射和它的授权范围解析到的没有同一个工作区 (同 P12 会话接口的 404): 不当派活, 照普通 @
    const link = hit ? hub.mappings.linksByGrant(x.grant.id).find((l) => hasBind(hit.mapping, l.conn)) : undefined;
    if (!link || !hit || !sameWorkspace(core, hub, hit.mapping, x.grant)) return next();
    if (!mappingAllowed(core, x.by, { act: SESSION, owner: link.owner, issuer: x.grant.uid })) {
      await reply(core, x.grant, x, denied(x.grant.name));
      return { handled: true };
    }
    // Hark 这类只在主人自己对话里干活的不在群里领单: 回一句, 不派不出卡; 它开工后按分支名自动出卡 (cards.ts harkCard)
    if (sessionViaOf(x.grant.product, x.grant.target) === "manual") {
      await reply(core, x.grant, x, PROGRESS_HARK_GROUP);
      return { handled: true };
    }
    const info = await issueRead(core, { uid: x.grant.uid, number: x.issue });
    const base: ProgressCard = { issue: x.issue, ...(info.title ? { title: info.title } : {}), ...(info.url ? { url: info.url } : {}), agent: x.grant.name, state: "queued", origin: "group", at: x.now };
    const card = await send(core, hub, link.conn, x, base);
    await openCard(core, hub, { channel: x.channel, issue: x.issue, grant: x.grant.id, conn: link.conn, tok: link.tok, u: hit.mapping.owner, card }, x.now);
    return { handled: true };
  },
};
