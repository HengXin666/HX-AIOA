import { CODE_REFILL_TOO_SOON, FEED_REFILL_GAP_MS, FEED_REFILL_WANT, parseFeedRefill, PATH_FEED_REFILL, pollTaskTitle, type ChatAgent, type FeedRefillAsk, type FeedRefillResult } from "@hx-aioa/protocol";
import { canRead, ownAccount } from "./api-chats";
import { CODE_FORBIDDEN, ERR_FORBIDDEN, POST } from "./constants";
import { type Core, type ReqCtx, ROOM, type Route, route } from "./core";
import { deliverTrigger } from "./ctx/grant-points";
import { fail, json, readJson } from "./http";
import { say } from "./prompts/book";

// 刷到底补货 (#896): POST /api/v1/feed/refill {channel}; 只有能读这个信息流群的人能发, 每群 15 分钟最多一次;
// 只记在内存 (重启丢了无妨, 最多多叫一次), 不落库。切点 feed.refill.deliver 的 core: 实现: 群里的定时巡群 Agent 逐个过 agent.trigger.deliver,
// 接了网关的当场送进它的任务对话, 其余在下一轮 next 的 refill 里看到
type Ask = FeedRefillAsk & { sent: Set<string> };
const asks = new WeakMap<Core, Map<string, Ask>>();
const asksOf = (core: Core): Map<string, Ask> => {
  let m = asks.get(core);
  if (!m) asks.set(core, (m = new Map()));
  return m;
};
const PROMPT = "agent-feed-refill";

/** 定时巡群 (有定时触发的云 Agent): 补货只叫它们。 */
const patrols = (agents: ChatAgent[] | undefined): ChatAgent[] => (agents ?? []).filter((a) => a.trigger);

/** 切点 feed.refill.deliver 的 core: 实现; 返回当场送达的 Agent 数。 */
export async function deliverRefill(core: Core, channel: string, ask: Ask): Promise<number> {
  const meta = core.chats.chat(channel);
  if (!meta) return 0;
  for (const agent of patrols(meta.agents)) {
    const title = pollTaskTitle(agent);
    const prompt = say(core.prompts, PROMPT, { title, room: meta.title || channel, want: String(ask.want) });
    try {
      if ((await deliverTrigger(core, { agent, channel, seq: 0, by: "", text: prompt, title, prompt })).handled) ask.sent.add(agent.keyId);
    } catch (e) {
      console.warn("补货转发失败, 等下一轮 next:", e);
    }
  }
  return ask.sent.size;
}

/** 定时巡群这一轮该不该补货: 上一轮开始之后有人刷到底, 且没当场送进它的对话。 */
export function refillFor(core: Core, channel: string, agent: Pick<ChatAgent, "keyId" | "lastRun" | "trigger">): FeedRefillAsk | undefined {
  const ask = asksOf(core).get(channel);
  if (!ask || !agent.trigger || ask.sent.has(agent.keyId) || ask.at <= (agent.lastRun ?? 0)) return undefined;
  return { want: ask.want, at: ask.at };
}

async function refill(c: ReqCtx): Promise<Response> {
  const account = ownAccount(c);
  if (!account) return fail(403, "补货只给群成员用, Agent 密钥不能发", CODE_FORBIDDEN);
  const body = parseFeedRefill(await readJson(c.req));
  if (typeof body === "string") return fail(400, body);
  const { channel } = body;
  if (!canRead(c.core, c.who, channel)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  if (c.core.chats.chat(channel)?.view !== "feed") return fail(400, "这个群不是信息流群");
  const now = Date.now();
  const last = asksOf(c.core).get(channel);
  if (last && now - last.at < FEED_REFILL_GAP_MS) return fail(429, "这个群刚叫过补货, 15 分钟内不再叫", CODE_REFILL_TOO_SOON);
  const ask: Ask = { want: FEED_REFILL_WANT, at: now, sent: new Set() };
  asksOf(c.core).set(channel, ask);
  const sent = await deliverRefill(c.core, channel, ask);
  const waiting = patrols(c.core.chats.chat(channel)?.agents).length - sent;
  return json({ sent, waiting, next: now + FEED_REFILL_GAP_MS } satisfies FeedRefillResult);
}

export const FEED_REFILL_ROUTES: Route[] = [route(POST, PATH_FEED_REFILL, ROOM, refill)];
