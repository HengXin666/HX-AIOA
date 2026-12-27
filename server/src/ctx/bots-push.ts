import { CTX_BOTS_FRAME, type CtxBotsFrame, type CtxGrant } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ownerSeesRoom } from "../perm";
import { ctxRooms } from "./access";
import { botsView } from "./mention";

// 同一轮里 (一次派活, 报到, 收回) 改到的令牌攒到微任务末尾一起推, 一个群只算一次
const due = new WeakMap<Core, CtxGrant[]>();

/**
 * 本群在读变了 (#1913): 给在线 (前台) 且看得到这个群的人各推一份自己视图的在读 (同 GET chats/{群}/ctx),
 * 端上就地换, 不再等帧后整份重读。只在本来就在跑的入口里推, 不新开请求与定时; 推送出错不影响这次改令牌。
 */
export function pushBots(core: Core, grants: readonly CtxGrant[], dep: BotsDeps = DEPS): void {
  const pending = due.get(core);
  if (pending) return void pending.push(...grants);
  const list = [...grants];
  due.set(core, list);
  queueMicrotask(() => {
    due.delete(core);
    void flush(core, list, dep).catch((e: unknown) => console.error("推送本群在读失败:", e));
  });
}

type BotsDeps = { rooms: (core: Core, g: CtxGrant) => string[]; view: typeof botsView; sees: (core: Core, channel: string) => boolean };
const DEPS: BotsDeps = { rooms: ctxRooms, view: botsView, sees: ownerSeesRoom };

async function flush(core: Core, grants: readonly CtxGrant[], dep: BotsDeps): Promise<void> {
  const owner = core.users.ownerId();
  const online = core.sockets.onlineUids?.(owner);
  if (!online?.size) return;
  for (const channel of new Set(grants.flatMap((g) => dep.rooms(core, g)))) {
    const meta = core.chats.chat(channel);
    if (!meta || meta.deleted) continue;
    const members = new Set(core.rooms.members(channel).map((m) => m.member));
    for (const uid of online) {
      if (uid === owner ? !dep.sees(core, channel) : !members.has(uid)) continue;
      core.sockets.toUser(uid, owner, { t: CTX_BOTS_FRAME, channel, view: await dep.view(core, channel, uid) } satisfies CtxBotsFrame);
    }
  }
}
