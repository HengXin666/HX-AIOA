import { KEY_PREFIX, MAX_PUSH_BOTS, PATH_BOT_SEND, PATH_CHAT_BOT, PATH_CHAT_BOT_ROTATE, PATH_CHAT_BOTS, parsePushBotPayload, pushBotNameError, type PushBotCreated, type PushBotList } from "@hx-aioa/protocol";
import { mintSecret } from "../auth";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, GET, POST } from "../constants";
import { OWNER, type ReqCtx, type Route, route } from "../core";
import { badJson, fail, json, readJson } from "../http";
import { closedRoom, seenRoom } from "../room-access";
import { ERR_BOT_GONE, ERR_BOT_NAME_TAKEN, ERR_BOT_ROOM_GONE, ERR_BOT_TOKEN } from "./constants";
import { bindKey, botView, botsIn, isPushBot, placeBot } from "./model";
import { sendPushBot } from "./points";

const param = (c: ReqCtx, i: number) => decodeURIComponent(c.params[i] ?? "");
const gone = () => fail(404, ERR_BOT_GONE, CODE_NOT_FOUND);

function listBots(c: ReqCtx): Response {
  return json({ bots: botsIn(c.core, param(c, 0)).map((s) => botView(c.core, s)) } satisfies PushBotList);
}

async function addBot(c: ReqCtx): Promise<Response> {
  const channel = param(c, 0);
  const closed = closedRoom(channel);
  if (closed) return fail(400, `${closed}建推送机器人`);
  const raw = (await readJson(c.req)) as { name?: unknown } | undefined;
  if (!raw || typeof raw !== "object") return badJson();
  const bad = pushBotNameError(raw.name);
  if (bad) return fail(400, bad);
  const name = (raw.name as string).trim();
  const minted = await mintSecret(KEY_PREFIX);
  // 从这里到落库不能有 await (#592)
  const room = botsIn(c.core, channel);
  if (room.length >= MAX_PUSH_BOTS) return fail(400, `每个群最多 ${MAX_PUSH_BOTS} 个推送机器人`);
  if (room.some((s) => s.name === name)) return fail(409, ERR_BOT_NAME_TAKEN, CODE_CONFLICT);
  const { src, token } = placeBot(c.core, channel, name, minted);
  return json({ bot: botView(c.core, src), token } satisfies PushBotCreated);
}

async function rotateBot(c: ReqCtx): Promise<Response> {
  const minted = await mintSecret(KEY_PREFIX);
  const src = c.core.registry.source(param(c, 1));
  if (!isPushBot(src, param(c, 0))) return gone();
  const token = bindKey(c.core, src, minted);
  return json({ bot: botView(c.core, src), token } satisfies PushBotCreated);
}

function removeBot(c: ReqCtx): Response {
  const src = c.core.registry.source(param(c, 1));
  if (!isPushBot(src, param(c, 0))) return gone();
  // 来源与令牌一起删, 群里已发的消息还在 (消息上记着名字)
  c.core.registry.deleteSource(src.id);
  return json({ ok: true });
}

// 机器人自己发: 令牌只认它绑定的这一个机器人与这一个群
async function sendBot(c: ReqCtx): Promise<Response> {
  if (c.who.owner) return fail(403, ERR_BOT_TOKEN, CODE_FORBIDDEN);
  const src = c.core.registry.source(param(c, 0));
  if (!isPushBot(src)) return gone();
  if (c.who.key.sourceId !== src.id || src.keyId !== c.who.key.id) return fail(403, ERR_BOT_TOKEN, CODE_FORBIDDEN);
  const chat = src.channel ?? "";
  if (!c.core.chats.chat(chat)) return fail(404, ERR_BOT_ROOM_GONE, CODE_NOT_FOUND);
  const payload = parsePushBotPayload(await readJson(c.req));
  if (typeof payload === "string") return fail(400, payload);
  return json(await sendPushBot(c.core, { bot: src, chat, payload }));
}

export const PUSH_BOT_ROUTES: Route[] = [
  route(GET, PATH_CHAT_BOTS, OWNER, seenRoom(listBots)),
  route(POST, PATH_CHAT_BOTS, OWNER, seenRoom(addBot)),
  route(POST, PATH_CHAT_BOT_ROTATE, OWNER, seenRoom(rotateBot)),
  route(DELETE, PATH_CHAT_BOT, OWNER, seenRoom(removeBot)),
  route(POST, PATH_BOT_SEND, "messages:send", sendBot),
];
