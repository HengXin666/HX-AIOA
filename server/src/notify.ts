import { navHref, type DeliveryChannel, type Envelope, type NavTarget, type WebPushPayload } from "@hx-aioa/protocol";
import { MIPUSH_ENDPOINT, WXPUSHER_ENDPOINT } from "./constants";
import type { Env } from "./env";
import { groupOf } from "./store";
import { payloadOf, type WebPush } from "./webpush/service";

/** 一次推送要的内容, 由送达切点的入参生成: 厂商通道用 title / text, Web Push 用 web, 小米带跳转目标 open。 */
export type PushNote = { title: string; text: string; urgent: boolean; open?: NavTarget | undefined; web: WebPushPayload };

/** 通道要的运行时: 小米的设备 token, WxPusher 的 uid (没设用环境变量), Web Push 的订阅与收件人 (uid, 缺省母号, #532)。 */
export type ChannelCtx = { env: Env; pushToken?: string | undefined; wxUid?: string | undefined; web?: WebPush | undefined; uid?: string | undefined };

type PushChannel = { ready(c: ChannelCtx): boolean; send(c: ChannelCtx, n: PushNote): Promise<void> };

// 推送渠道注册表 (#1194): 加渠道只在这里加一项; 唯一的调用方是切点 push.deliver 的 core:, 别处不直接发推送
export const DELIVERY_CHANNELS: Partial<Record<DeliveryChannel, PushChannel>> = {
  mipush: {
    ready: (c) => Boolean(c.env.MIPUSH_APP_SECRET && c.env.MIPUSH_PACKAGE && c.pushToken),
    send: (c, n) => miPush(c.env.MIPUSH_APP_SECRET!, c.env.MIPUSH_PACKAGE!, c.pushToken!, n.title, n.text, miPayload(n.open, n.text)),
  },
  wxpusher: {
    ready: (c) => Boolean(c.env.WXPUSHER_APP_TOKEN && (c.wxUid || c.env.WXPUSHER_UID)),
    send: (c, n) => wxPusher(c.env.WXPUSHER_APP_TOKEN!, (c.wxUid || c.env.WXPUSHER_UID)!, n.text),
  },
  webpush: {
    ready: (c) => Boolean(c.web?.ready(c.uid)),
    send: (c, n) => c.web!.notify(n.web, n.urgent, c.uid).then((r) => void (r.dropped && console.log("Web Push 订阅失效已删:", r.dropped))),
  },
};

export function hasFallback(env: Env): boolean {
  return Boolean(env.MIPUSH_APP_SECRET || env.WXPUSHER_APP_TOKEN);
}

/**
 * 消息兜底推送的内容: 多条时正文带条数, Web Push 按最后一条 (发送者, 群, seq)。
 * 点开去哪 (#34479): 消息自带跳转目标就去那里, 否则定位到这条本身 (群 + seq); 只给群时议题里的消息, 已翻出窗口的旧消息在群流里找不到。
 */
export function messageNote(last: Envelope, x: { title: string; body: string; count: number; urgent: boolean }): PushNote {
  const channel = groupOf(last);
  const open = (last.kind === "event" ? last.data.open : undefined) ?? (channel ? { to: "chat" as const, channel, seq: last.seq } : undefined);
  return { title: x.title, text: x.count > 1 ? `${x.count} 条新消息: ${x.body}` : x.body, urgent: x.urgent, open, web: payloadOf(last, x.count) };
}

/** 按注册表把 note 发到 channels 里已就绪的通道; 一个通道失败不影响别的。 */
export async function sendFallback(c: ChannelCtx, channels: Iterable<DeliveryChannel>, note: PushNote): Promise<void> {
  const tasks = [...new Set(channels)].flatMap((id) => {
    const ch = DELIVERY_CHANNELS[id];
    return ch?.ready(c) ? [ch.send(c, note)] : [];
  });
  for (const r of await Promise.allSettled(tasks)) {
    if (r.status === "rejected") console.error("兜底推送失败:", r.reason);
  }
}

// 参数以小米推送服务端 API 文档为准, 首次接入时需要核对
/** 小米推送的 payload: 带跳转目标时是 JSON {"text","open","url"} (安卓按 open 打开), 否则是正文。 */
export function miPayload(open: NavTarget | undefined, text: string): string {
  return open ? JSON.stringify({ text, open, url: navHref(open) }) : text;
}

async function miPush(secret: string, pkg: string, regId: string, title: string, text: string, payload: string): Promise<void> {
  const form = new URLSearchParams({
    registration_id: regId,
    restricted_package_name: pkg,
    title,
    description: text,
    payload,
    pass_through: "0",
    notify_type: "-1",
  });
  const res = await fetch(MIPUSH_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `key=${secret}` },
    body: form,
  });
  if (!res.ok) throw new Error(`MiPush 状态码 ${res.status}`);
}

async function wxPusher(appToken: string, uid: string, text: string): Promise<void> {
  const res = await fetch(WXPUSHER_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appToken, content: text, summary: text, contentType: 1, uids: [uid] }),
  });
  if (!res.ok) throw new Error(`WxPusher 状态码 ${res.status}`);
}
