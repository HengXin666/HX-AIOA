import { MAIL_CHANNEL, PATH_CHATS, PATH_MAIL, PATH_MAIL_FACETS, type ChatMeta, type Envelope, type MailFacets } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { chats } from "../../../core/chats";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import MailView from "./MailView";

// ?mock=mail (#1594): 信存邮件插件后端 (id 以 ml_ 开头, 没有 seq), 列表与正文走邮件接口; 截图自检列表与详情
const MIN = 60_000;
const NOW = Date.now();
const CHATS: ChatMeta[] = [{ channel: MAIL_CHANNEL, title: "邮件", view: "mail", updated: NOW } as ChatMeta];
const mail = (i: number, vendor: string, from: string, title: string, summary: string, agoMin: number, extra: Record<string, unknown> = {}): Envelope =>
  ({
    id: `ml_demo${i}`,
    seq: 0,
    ts: NOW - agoMin * MIN,
    kind: "event",
    channel: MAIL_CHANNEL,
    priority: extra.otp ? "need_me" : "worth_reading",
    source: { id: `mail:${vendor}`, name: vendor, type: "email", icon: "mail" },
    data: { title, summary, severity: extra.otp ? "normal" : "info", mail: { from, to: "me@hx.io", vendor, category: "云服务", via: "cf", body: "html", ...extra } },
  }) as Envelope;
const ITEMS: Envelope[] = [
  mail(1, "github.com", "noreply@github.com", "Your GitHub launch code", "Here is your GitHub launch code: 482913", 2, { kind: "otp", otp: { code: "482913" }, code: "482913" }),
  mail(2, "cloudflare.com", "noreply@notify.cloudflare.com", "Workers 用量周报", "本周 Durable Objects 行写入 38,310 行, 较上周下降 12%。", 25, { kind: "normal", brief: "本周 DO 行写入下降 12%" }),
  mail(3, "github.com", "notifications@github.com", "[HX-AIOA] PR #1585 已合入", "HengXin666 merged #1585 into main.", 70, { kind: "github" }),
  mail(4, "aliyun.com", "service@aliyun.com", "账单提醒: 12 月账单已出", "您 12 月的账单金额为 ¥23.60, 请于 1 月 5 日前支付。", 180, { kind: "bill", facts: [{ label: "金额", value: "¥23.60" }] }),
];
const FACETS: MailFacets = {
  vendors: [
    { key: "github.com", count: 2, last: ITEMS[0]!.ts, from: "noreply@github.com" },
    { key: "cloudflare.com", count: 1, last: ITEMS[1]!.ts, from: "noreply@notify.cloudflare.com" },
    { key: "aliyun.com", count: 1, last: ITEMS[3]!.ts, from: "service@aliyun.com" },
  ],
  accounts: [{ key: "me@hx.io", count: 4, last: ITEMS[0]!.ts }],
  categories: [{ key: "云服务", count: 4, last: ITEMS[0]!.ts }],
};
const BODY = `<div style="font-family:sans-serif;padding:16px"><h2>Workers 用量周报</h2><p>本周 Durable Objects 行写入 <b>38,310</b> 行, 较上周下降 12%。</p><p>邮件正文存在邮件插件后端, 按需读取。</p></div>`;

mockApi(MOCK_USERS[0]!, (path) => {
  if (path === PATH_CHATS) return { chats: CHATS };
  if (path === PATH_MAIL_FACETS) return FACETS;
  if (path === PATH_MAIL) return { messages: ITEMS, more: false };
  if (path.startsWith(`${PATH_MAIL}/`) && path.endsWith("/body")) return { html: BODY };
  return undefined;
});

export default function MailHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void mockSignIn()
      .then(() => chats.loadChats())
      .then(() => setReady(true));
  }, []);
  return <div className="flex h-dvh w-full">{ready && <div className="min-w-0 flex-1"><MailView channel={MAIL_CHANNEL} layout="wide" /></div>}</div>;
}
