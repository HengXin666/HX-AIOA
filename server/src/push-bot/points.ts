import { PUSH_BOT_LEVEL_MAP, type EventData, type PushBotSent } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { sourceOf } from "../agent-source";
import type { Core } from "../core";
import { type GrantPoints } from "../ctx/grant-points";
import { aop } from "../aop/run";
import { ApiFail } from "../http";
import { CODE_BAD_REQUEST } from "../constants";

type In = GrantPoints["bot.send"]["in"];

/** 切点 bot.send (#718): core: 正文转成群消息, level 定级别与提醒优先级, link 成点开地址, 以机器人自己的名字走默认推送路由。 */
export const sendPushBot = (core: Core, x: In): Promise<PushBotSent> =>
  aop.run(core, "bot.send", x, async ({ bot, chat, payload }) => {
    const input = messageInput({ text: payload.text, ...(payload.title ? { title: payload.title } : {}) });
    if (typeof input === "string") throw new ApiFail(400, CODE_BAD_REQUEST, input);
    const level = PUSH_BOT_LEVEL_MAP[payload.level];
    input.channel = chat;
    input.priority = level.priority;
    // messageInput 只产 event
    const data = input.data as EventData;
    data.severity = level.severity;
    if (payload.link) data.url = payload.link.url;
    const ev = await core.pipeline.fromInput(input, { source: sourceOf(bot, bot.name), sourceInfo: bot });
    return { id: ev.id, seq: ev.seq };
  });
