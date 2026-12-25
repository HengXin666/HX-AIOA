// 群密钥订全局消息流 (#1195): 订阅身份就是这把 key, 范围是它的读群白名单 (key.channels), 不另造外接令牌; 鉴权与吊销都跟着 key
import { CTX_STREAM_KEY_PREFIX, KEY_PREFIX, PATH_CTX_STREAM, USER_SOURCE_PREFIX, ctxFromEnvelope, ctxStreamKeyId, dmPeers, globMatch, type ChatAgentMe, type CtxMsg, type CtxStreamFilter, type Envelope, type KeyInfo } from "@hx-aioa/protocol";
import { agentMe, touchAgent } from "../api-presence";
import { CODE_RATE_LIMITED, ERR_RATE, GET } from "../constants";
import type { Core } from "../core";
import { runOp } from "../aop/op";
import { fail } from "../http";
import { serveStream, streamSubscribe, type KeySub, type StreamReader, type Via } from "./stream";

const READ_SCOPE = "events:read";
const OP_STREAM = "listen.stream";

/** 订阅 id 是不是群密钥的; 是就给 keyId。 */
export const keyOfStreamId = (id: string | undefined): string | null => (id?.startsWith(CTX_STREAM_KEY_PREFIX) ? id.slice(CTX_STREAM_KEY_PREFIX.length) : null);

const usable = (k: KeyInfo | null, now = Date.now()): k is KeyInfo => !!k && !(k.expires && k.expires < now) && k.scopes.includes(READ_SCOPE);

/** 这把 key 此刻还能订流吗: 在库里, 没过期, 有读权限; 能就给它的身份 (名字与读群白名单以群资料为准) 与颁发人。 */
export function keyMe(core: Core, keyId: string): { me: ChatAgentMe; uid: string } | null {
  const k = core.registry.key(keyId);
  return usable(k) ? { me: agentMe(core, k), uid: k.userId } : null;
}

// 读者: 看得到的群只按读群白名单 (同 role=chat 长连与 GET /chats/{群}/messages), 不过外接令牌的过滤器与议题范围
class KeyReader implements StreamReader {
  private readonly names = new Map<string, string>();

  constructor(
    private readonly core: Core,
    private readonly me: ChatAgentMe,
    private readonly uid: string,
  ) {}

  sees(channel: string | undefined): boolean {
    return !!channel && this.me.reads.some((p) => globMatch(p, channel));
  }

  roomName(ch: string): string {
    let n = this.names.get(ch);
    if (n === undefined) {
      const pair = dmPeers(ch);
      const peer = pair ? (pair[0] === this.uid ? pair[1] : pair[0]) : null;
      const u = peer ? this.core.users.get(peer) : null;
      n = this.core.chats.chat(ch)?.title || (u ? u.display || u.name : ch);
      this.names.set(ch, n);
    }
    return n;
  }

  private nameOf = (src: string): string | undefined => {
    const u = src.startsWith(USER_SOURCE_PREFIX) ? this.core.users.get(src.slice(USER_SOURCE_PREFIX.length)) : null;
    return u ? u.display || u.name : undefined;
  };

  msg(ev: Envelope): CtxMsg | null {
    return ev.deleted ? null : ctxFromEnvelope(ev, { roomName: this.roomName(ev.channel ?? ""), nameOf: this.nameOf });
  }
}

/** 按 key 此刻的读群白名单建订阅, 过同一个订阅切点; 拒绝给原因。 */
export async function subForKey(core: Core, me: ChatAgentMe, uid: string, filter: CtxStreamFilter, via: Via, push = false): Promise<KeySub | string> {
  const rd = new KeyReader(core, me, uid);
  // 推送用 (#21443): 读者按白名单逐群判, 订阅切点只要指定的群在不在里面, 不整表读群资料
  const rooms = (push ? (filter.rooms ?? []) : core.chats.chats().map((m) => m.channel)).filter((ch) => rd.sees(ch));
  const out = await streamSubscribe(core, { uid, key: me, filter, rooms, via });
  return out.deny ?? { key: me, uid, rd, filter: out.filter };
}

/** GET /ctx/stream 用群密钥 (cred 不是外接令牌时): 不是这个接口或 key 认不出给 null (调用方回 401); 连上记活跃, WS 进 presence 的 "在监听"。 */
export async function keyStream(core: Core, req: Request, url: URL, cred: string): Promise<Response | null> {
  if (req.method !== GET || url.pathname !== PATH_CTX_STREAM || !cred.startsWith(KEY_PREFIX)) return null;
  const key = await core.registry.keyBySecret(cred);
  if (!usable(key)) return null;
  if (!core.registry.allow(key)) return fail(429, ERR_RATE, CODE_RATE_LIMITED);
  const me = agentMe(core, key);
  const uid = key.userId;
  const res = await runOp(core, OP_STREAM, { method: req.method, path: url.pathname, req, key: key.id }, () =>
    serveStream(core, req, url, {
      id: ctxStreamKeyId(key.id),
      open: (f, via) => subForKey(core, me, uid, f, via),
      att: { keyId: key.id, reads: me.reads, name: me.name },
    }),
  );
  touchAgent(core, key.id);
  if (res.webSocket) core.presence.listenerChanged(me.reads);
  return res;
}
