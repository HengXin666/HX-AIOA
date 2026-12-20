import { FEED_READ_SCOPE, FEED_SIGNAL_PAGE, parseFeedSignalWrite, PATH_FEED_SIGNALS, QUERY_FEED_GROUP, QUERY_SINCE, type FeedSignal, type FeedSignalPage, type FeedSignalWriteResult } from "@hx-aioa/protocol";
import { agentByKey, canRead, ownAccount } from "./api-chats";
import { CODE_FORBIDDEN, ERR_FORBIDDEN, GET, POST } from "./constants";
import { type ReqCtx, ROOM, type Route, route } from "./core";
import { clampInt, fail, json, readJson } from "./http";

const forbidden = (text = ERR_FORBIDDEN) => fail(403, text, CODE_FORBIDDEN);
const sinceOf = (c: ReqCtx) => clampInt(c.url.searchParams.get(QUERY_SINCE), 0, Number.MAX_SAFE_INTEGER);

// 群 Agent 读本群的增量反馈 (切点 perm.check: 读反馈单独授权 feedback:read, 不跟着推送权限走)
function agentRead(c: ReqCtx): Response {
  if (c.who.owner || !c.who.key.scopes.includes(FEED_READ_SCOPE)) return forbidden(`这把密钥没有读反馈的权限 (${FEED_READ_SCOPE}), 请主人在群资料里重新接入`);
  const { channel } = agentByKey(c);
  const rows = c.core.chats.signals.since(channel, sinceOf(c), FEED_SIGNAL_PAGE + 1);
  const page = rows.slice(0, FEED_SIGNAL_PAGE);
  const signals: FeedSignal[] = page.map(({ account, ...s }) => ({ ...s, by: c.core.users.get(account)?.display ?? account }));
  const cursor = page.at(-1)?.cursor ?? sinceOf(c);
  return json({ signals, cursor: String(cursor), more: rows.length > page.length } satisfies FeedSignalPage);
}

// 客户端拿本人在某个群的信号 (同步标记); 不带 group 的是 Agent
function listSignals(c: ReqCtx): Response {
  const account = ownAccount(c);
  if (!account) return agentRead(c);
  const group = c.url.searchParams.get(QUERY_FEED_GROUP) ?? "";
  if (!group) return fail(400, `需要 ?${QUERY_FEED_GROUP}=<群>`);
  if (!canRead(c.core, c.who, group)) return forbidden();
  const signals = c.core.chats.signals.mine(account, group, sinceOf(c));
  return json({ signals, cursor: String(signals.at(-1)?.cursor ?? sinceOf(c)), more: false } satisfies FeedSignalPage);
}

// 客户端写信号: 只写真正变了的行; 读不到的群一条都不写
async function writeSignals(c: ReqCtx): Promise<Response> {
  const account = ownAccount(c);
  if (!account) return forbidden("Agent 密钥不能写反馈");
  const body = parseFeedSignalWrite(await readJson(c.req));
  if (typeof body === "string") return fail(400, body);
  const groups = [...new Set(body.patches.map((p) => p.group))];
  if (groups.some((g) => !canRead(c.core, c.who, g))) return forbidden();
  const now = Date.now();
  let changed = 0;
  const signals: FeedSignal[] = [];
  for (const p of body.patches) {
    const r = c.core.chats.signals.apply(account, p, now);
    if (r.changed) changed++;
    if (r.signal) signals.push(r.signal);
  }
  return json({ signals, changed } satisfies FeedSignalWriteResult);
}

export const FEED_SIGNAL_ROUTES: Route[] = [route(GET, PATH_FEED_SIGNALS, ROOM, listSignals), route(POST, PATH_FEED_SIGNALS, ROOM, writeSignals)];
