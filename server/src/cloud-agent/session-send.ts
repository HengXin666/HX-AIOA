import { CLOUD_AGENT_CODE, CLOUD_AGENT_MEDIA_TIMEOUT_MS, CLOUD_AGENT_NEW_TALK_TIMEOUT_MS, pollRelays, type CloudAgentSendMedia, type CloudMessage } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN } from "../constants";
import type { Core } from "../core";
import { sendSession, type GrantAdvices } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { createProject, watchAccount } from "./account-ops";
import { gwJobDefer, gwJobOpen } from "./gw-prefetch";
import { assertNotLocalLocked } from "@hx-aioa/protocol";
import { preWatchBridge } from "./bridge-watch";
import { notePending } from "./bridge-runs";
import { recordItems } from "./render";
import type { CloudAgentHub } from "./plugin";

const ERR_NOT_ISSUER = "这条网关不是颁发这个 Agent 的人接入的, 不能往上面派活";
const ERR_NO_PROJECT = "网关新开对话没有回对话 id";

/** 网关发消息的 media 字段与超时: 带图时上游要先上传附件, 等得久一些。 */
const withMedia = (media?: CloudAgentSendMedia[]): [Record<string, unknown>, number | undefined] => (media?.length ? [{ media }, CLOUD_AGENT_MEDIA_TIMEOUT_MS] : [{}, undefined]);

// 网关往云端那一跳超时后隔这么久重来一次 (#2305)
export const HOP_RETRY_GAP_MS = 2_000;
// 发消息超时后在对话最近这么多条里找刚发的那条
const HOP_LANDED_LOOKBACK = 20;
const timedOut = (e: unknown): boolean => !!(e as { timedOut?: boolean } | null)?.timedOut;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 网关一跳超时只重来一次 (#2305): 超时才重来, 别的错原样抛。landed 给了 (发消息那一跳) 就先看对话里有没有这条,
 * 有就当已送达, 不重发 (网关可能已经收下); 没给 (发之前的读) 直接重来。第二次再失败原样抛给调用方记原因。
 */
export async function hopRetry<T>(run: () => Promise<T>, landed?: () => Promise<T | undefined>, gap = HOP_RETRY_GAP_MS): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (!timedOut(e)) throw e;
    const hit = landed ? await landed().catch(() => undefined) : undefined;
    console.warn(`[cloud-agent] hop timeout, ${hit ? "已在对话里, 不重发" : "重来一次"}: ${e instanceof Error ? e.message : String(e)}`);
    if (hit) return hit;
    await pause(gap);
    return run();
  }
}

/** 对话里有没有刚发的那条: 用户消息, 正文相同, 发起之后建的。 */
export const landedIn = (list: readonly CloudMessage[], text: string, since: number): CloudMessage | undefined =>
  list.find((m) => m.role === "user" && m.text.trim() === text.trim() && m.createdAt >= since);

/**
 * 切点 agent.session.send 上云 Agent 插件的一层 (#612 P12, 设计第 7 节): 只接本插件登记过的网关, 别的交给下一层; media 原样转成网关的 media 字段 (#691)。
 * 有对话发到那个对话; 只有账号先在同一账号下新开对话 (重置会话); 都没有发到 Agent 当前的对话, 回来的账号与对话由调用方记下。从不删或归档旧对话。
 */
export const SESSION_SEND_ASPECTS: GrantAdvices<CloudAgentHub> = {
  "agent.session.send": async (hub, jp, next) => {
    const x = jp.input;
    const owner = hub.ownerOf(x.gateway);
    if (owner === null) return next();
    if (owner !== x.uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_NOT_ISSUER);
    const svc = hub.of(owner);
    // 本地锁定账号只限桌面本地使用, ctx 发出的 send / bridge / 桥接转发 / 劝导统一在此兜底拦截
    // 发之前读网关 (GET /workspace) 超时肯定没发出, 重来一次 (#2305)
    await hopRetry(() => assertNotLocalLocked(svc, x.gateway, { agentId: x.agentId, ...(x.accountId ? { accountId: x.accountId } : {}) }));
    const since = Date.now() - HOP_RETRY_GAP_MS;
    if (!x.accountId) {
      // 桥接转发不记发送 (#1360): 回调与忙碌判定回落 ctx_bridge; 发消息超时先看 Agent 当前对话里有没有这条 (#2305)
      const r = await hopRetry(
        () => svc.send(x.gateway, x.agentId, x.text, undefined, ...withMedia(x.media), !x.bridge),
        async () => {
          const m = landedIn(await svc.messages(x.gateway, x.agentId, {}, HOP_LANDED_LOOKBACK), x.text, since);
          return m ? { accepted: true as const, agentId: x.agentId, messageId: m.id } : undefined;
        },
      );
      if (x.bridge && r.messageId) notePending(x.gateway, r.messageId, { uid: owner, agentId: x.agentId, ...(r.accountId ? { accountId: r.accountId } : {}), ...(r.projectId ? { projectId: r.projectId } : {}), text: x.text, at: Date.now() });
      if (r.messageId && hub.bridges && hub.ctx) await preWatchBridge(hub.bridges, hub.ctx, { uid: owner, gateway: x.gateway, mid: r.messageId, agentId: x.agentId, runEvents: svc.runEvents(x.gateway), ...(r.accountId ? { accountId: r.accountId } : {}), ...(r.projectId ? { projectId: r.projectId } : {}) });
      return { ...(r.accountId ? { accountId: r.accountId } : {}), ...(r.projectId ? { projectId: r.projectId } : {}), ...(r.messageId ? { messageId: r.messageId } : {}) };
    }
    // 新开对话 (新桥接, 自动接入, 重置) 上游先建会话再收第一条, 慢; 建对话与这第一条按 CLOUD_AGENT_NEW_TALK_TIMEOUT_MS 等, 不用默认 20 秒 (502 排查片)
    const fresh = !x.projectId;
    // Worker 交来的调度接入 (#1681): 新开对话这三把写交 Worker 投, 原文回来后在这里按原路重放记账
    if (fresh && !x.media?.length && !x.bridge && gwJobOpen()) {
      const d = await svc.direct(x.gateway);
      if (gwJobDefer({ base: d.base, token: d.token, accountId: x.accountId, title: x.title, text: x.text, ms: CLOUD_AGENT_NEW_TALK_TIMEOUT_MS, watch: !!(hub.bridges && hub.ctx) })) return { accountId: x.accountId };
    }
    const projectId = x.projectId ?? (await createProject(svc, x.gateway, x.accountId, x.title, CLOUD_AGENT_NEW_TALK_TIMEOUT_MS)).id;
    if (!projectId) throw new ApiFail(502, CLOUD_AGENT_CODE, ERR_NO_PROJECT);
    const [extra, ms] = withMedia(x.media);
    const accountId = x.accountId;
    const r = await hopRetry(
      () => svc.sendToProject(x.gateway, accountId, projectId, x.text, extra, fresh ? Math.max(ms ?? 0, CLOUD_AGENT_NEW_TALK_TIMEOUT_MS) : ms, !x.bridge),
      async () => {
        const m = landedIn(await svc.messages(x.gateway, x.agentId, { accountId, projectId }, HOP_LANDED_LOOKBACK), x.text, since);
        return m ? { accepted: true as const, projectId, messageId: m.id } : undefined;
      },
    );
    if (x.bridge && r.messageId) notePending(x.gateway, r.messageId, { uid: owner, agentId: x.agentId, accountId: x.accountId, projectId, text: x.text, at: Date.now() });
    if (r.messageId && hub.bridges && hub.ctx) {
      // 回调前也看上游动态 (#712): 请网关盯这个对话的实时动态, 再登记看动态的盯梢 (不是桥接的到点自己丢)
      await watchAccount(svc, x.gateway, x.accountId, projectId).catch(() => undefined);
      await preWatchBridge(hub.bridges, hub.ctx, { uid: owner, gateway: x.gateway, mid: r.messageId, agentId: x.agentId, accountId: x.accountId, projectId, runEvents: svc.runEvents(x.gateway) });
    }
    return { accountId: x.accountId, projectId, ...(r.messageId ? { messageId: r.messageId } : {}) };
  },
  // 定时巡群被 @ (#752): 接入时选了本插件登记的网关账号, 以网关主人身份投进它建定时任务的那个对话 (再过一遍 agent.session.send); 没有账号与对话的交给下一层, 等下一轮 next
  "agent.trigger.deliver": async (hub, jp, next, ctx) => {
    const x = jp.input;
    const t = x.agent.target;
    const owner = t && pollRelays(x.agent) ? hub.ownerOf(t.gateway) : null;
    if (!t || owner === null) return next();
    await sendSession(ctx.core() as Core, { uid: owner, gateway: t.gateway, agentId: t.agentId, accountId: t.accountId!, projectId: t.projectId!, title: x.title, text: x.prompt });
    return { handled: true };
  },
  // 执行记录 (#712): 本插件登记的网关, 且是颁发人接入的, 取这个对话最近的消息
  "agent.turn.record": async (hub, jp, next) => {
    const x = jp.input;
    const t = x.grant.target;
    const owner = t?.gateway ? hub.ownerOf(t.gateway) : null;
    if (!x.allowed || !t || owner === null || owner !== x.grant.uid) return next();
    // 范围令牌每群一个对话 (#723): 有本群的对话取它
    const s = x.session ?? (t.accountId && t.projectId ? { accountId: t.accountId, projectId: t.projectId } : null);
    const list = await hub.of(owner).messages(t.gateway, t.agentId, s ?? {}, x.limit);
    return { items: recordItems(list, x.mid) };
  },
};
