import { PUSH_BOT_RATE_PER_MIN, PUSH_BOT_SOURCE_TYPE, type KeyInfo, type PushBot, type SourceInfo } from "@hx-aioa/protocol";
import type { Minted } from "../auth";
import type { Core } from "../core";
import { PUSH_BOT_ICON } from "./constants";

// 推送机器人 = 注册表里一条 pushbot 来源 (名字, 绑定的群) + 一把只有 messages:send, 白名单只有本群的 key; 不另建表
const SEND_ONLY = ["messages:send" as const];

export const isPushBot = (s: SourceInfo | null | undefined, channel?: string): s is SourceInfo =>
  !!s && s.type === PUSH_BOT_SOURCE_TYPE && (channel === undefined || s.channel === channel);

export function botView(core: Core, src: SourceInfo): PushBot {
  const key: KeyInfo | null = src.keyId ? core.registry.key(src.keyId) : null;
  const bot: PushBot = { id: src.id, name: src.name, channel: src.channel ?? "", prefix: key?.prefix ?? "", created: src.created };
  if (key?.used) bot.used = key.used;
  return bot;
}

export const botsIn = (core: Core, channel: string): SourceInfo[] => core.registry.sources().filter((s) => isPushBot(s, channel));

// 来源与令牌一起落库; mint 之后不能有 await (#592)
export function placeBot(core: Core, channel: string, name: string, minted: Minted): { src: SourceInfo; token: string } {
  const src = core.registry.createSource({ name, type: PUSH_BOT_SOURCE_TYPE, channel, icon: PUSH_BOT_ICON });
  return { src, token: bindKey(core, src, minted) };
}

/** 换一把新令牌: 旧的立即删掉 (轮换后旧令牌 401)。 */
export function bindKey(core: Core, src: SourceInfo, minted: Minted): string {
  if (src.keyId) core.registry.deleteKey(src.keyId);
  const { info, key } = core.registry.addKey({ name: src.name, scopes: SEND_ONLY, channels: [src.channel ?? ""], ratePerMin: PUSH_BOT_RATE_PER_MIN, sourceId: src.id }, minted);
  src.keyId = info.id;
  core.registry.saveSource(src);
  return key;
}
