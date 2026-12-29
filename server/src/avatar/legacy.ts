import { ANIME_SPAN, CHAT_SYNC_AVATARS, acctHolder, type ChatSyncFrame, type CtxGrant } from "@hx-aioa/protocol";
import type { Core } from "../core";

// 过渡一个版本 (#2123, #30295 第 5 节): 老客户端还在写老字段 (令牌 avatar, 发送者 avatar, 设置 caFaces), 写进头像表, 新版两端看到同一张

const frame = (core: Core) => core.sockets.toAllClients({ t: "chat_sync", topic: CHAT_SYNC_AVATARS } satisfies ChatSyncFrame);

/** 老接口改了某个对象的图: 有图写自己那行, null 删掉 (回到跟账号 / 默认)。 */
export function mirrorLegacy(core: Core, holder: string, photo: string | null, by: string): void {
  const s = core.avatars;
  if (!s) return;
  if (photo ? s.put(holder, { photo }, by) : s.del(holder)) frame(core);
}

/** 老客户端改了设置 caFaces (裸账号 id): 落到已知的 acct:网关/账号 (表里有行的, 被令牌或定时巡群接着的); 认不出网关的跳过。 */
export function mirrorCaFaces(core: Core, before: unknown, after: unknown, by: string): void {
  const s = core.avatars;
  if (!s) return;
  const a = (before && typeof before === "object" ? before : {}) as Record<string, string>;
  const b = (after && typeof after === "object" ? after : {}) as Record<string, string>;
  const targets = [...(core.ctx?.store?.live?.() ?? []).map((g) => g.target), ...core.chats.chats().flatMap((c) => (c.agents ?? []).map((x) => x.target))];
  let n = 0;
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[id] === b[id]) continue;
    const hs = new Set([...[...s.all().keys()].filter((h) => h.startsWith("acct:") && h.endsWith(`/${id}`)), ...targets.flatMap((t) => (t?.accountId === id ? [acctHolder(t.gateway, id)] : []))]);
    for (const h of hs) if (typeof b[id] === "string" && b[id] ? s.put(h, { photo: b[id] }, by) : s.del(h)) n++;
  }
  if (n) frame(core);
}

/** 新接入的令牌第一次生成了种子 (agent.face.generate) 且接了网关账号: 账号还没行就把种子提到账号上 (定 A: 同一个 Hark 一张主头像)。 */
export function adoptNewFace(core: Core, g: CtxGrant): void {
  const s = core.avatars;
  const t = g.target;
  if (!s || !t?.accountId || !g.faceSeed || g.avatar) return;
  const h = acctHolder(t.gateway, t.accountId);
  if (!s.get(h) && s.put(h, { seed: g.faceSeed, span: ANIME_SPAN }, g.uid)) frame(core);
}
