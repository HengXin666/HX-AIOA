import { navHref, type DeliveryChannel, type Envelope } from "@hx-aioa/protocol";
import { MIPUSH_ENDPOINT, WXPUSHER_ENDPOINT } from "./constants";
import type { Env } from "./env";
import type { WebPush } from "./webpush/service";

export type FallbackJob = {
  // 通知标题: 切点 push.deliver 入参的 title (切面改过的照用), 小米推送按它出标题
  title: string;
  preview: string;
  count: number;
  pushToken: string | undefined;
  channels: Set<DeliveryChannel>;
  wxUid: string | undefined;
  // Web Push 要最后一条的群与 seq; 有 alert 时用 high 紧急度
  last: Envelope;
  urgent: boolean;
  web?: WebPush | undefined;
};

export function hasFallback(env: Env): boolean {
  return Boolean(env.MIPUSH_APP_SECRET || env.WXPUSHER_APP_TOKEN);
}

export async function sendFallback(env: Env, job: FallbackJob): Promise<void> {
  const text = job.count > 1 ? `${job.count} 条新消息: ${job.preview}` : job.preview;
  const tasks: Promise<void>[] = [];
  if (job.channels.has("mipush") && env.MIPUSH_APP_SECRET && env.MIPUSH_PACKAGE && job.pushToken) {
    tasks.push(miPush(env.MIPUSH_APP_SECRET, env.MIPUSH_PACKAGE, job.pushToken, job.title, text, miPayload(job.last, text)));
  }
  const uid = job.wxUid || env.WXPUSHER_UID;
  if (job.channels.has("wxpusher") && env.WXPUSHER_APP_TOKEN && uid) {
    tasks.push(wxPusher(env.WXPUSHER_APP_TOKEN, uid, text));
  }
  if (job.channels.has("webpush") && job.web?.ready()) {
    tasks.push(job.web.send(job.last, job.count, job.urgent).then((r) => void (r.dropped && console.log("Web Push 订阅失效已删:", r.dropped))));
  }
  const results = await Promise.allSettled(tasks);
  for (const r of results) {
    if (r.status === "rejected") console.error("兜底推送失败:", r.reason);
  }
}

// 参数以小米推送服务端 API 文档为准, 首次接入时需要核对
/** 小米推送的 payload: 消息带跳转目标时是 JSON {"text","open","url"} (安卓按 open 打开), 否则是正文。 */
export function miPayload(last: Envelope, text: string): string {
  const open = last.kind === "event" ? last.data.open : undefined;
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
