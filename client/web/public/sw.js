// HX-AIOA Service Worker: 只处理 Web Push 通知; 不做离线缓存, 不拦截 fetch, 免得和静态资源缓存冲突
const HOME = "/";
const CHAT_HASH = "/#/c/";
const DEFAULT_TITLE = "HX-AIOA";
// 通知按钮 (#416, 对照安卓 MessageActions): 回复与标为已读交给页面做 (SW 没有登录态), 常量同 core/page-alert-model.ts
const PUSH_ACTION = "push-action";
const ACT_REPLY = "reply";
const ACT_READ = "read";
const CHAT_ACTIONS = [
  { action: ACT_REPLY, type: "text", title: "回复", placeholder: "回复..." },
  { action: ACT_READ, title: "标为已读" },
];

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);

function readPayload(event) {
  if (!event.data) return {};
  try {
    return event.data.json();
  } catch {
    return { body: event.data.text() };
  }
}

const CLAIM_MS = 400;

const windows = () =>
  self.clients.matchAll({ type: "window", includeUncontrolled: true });

// 问开着的页面这条归不归它 (core/page-alert.ts claimPush); 没回或回 false 时 SW 照常弹
function claimed(client, p) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const timer = setTimeout(() => resolve(false), CLAIM_MS);
    ch.port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data === true);
    };
    client.postMessage(
      { t: "push-claim", channel: p.channel, url: p.url, seq: p.seq },
      [ch.port2],
    );
  });
}

async function onPush(event) {
  const p = readPayload(event);
  const list = await windows();
  // 页面在前台可见: 页面自己会显示, 不再弹系统通知
  if (list.some((c) => c.visibilityState === "visible")) return;
  // 页面开着在后台且已经收到这条: 由页面弹 (页面内提醒, #416), 免得一条消息两个通知
  if (
    p.channel &&
    (await Promise.all(list.map((c) => claimed(c, p)))).some(Boolean)
  )
    return;
  // Agent GUI 审批 (#126) 直接带 url ("/#/agent/gui/<主机>/<会话>"); 同 tag 的旧通知被替换, 静默推送不出声
  // 群消息定位到这条本身 (#34479): 只进群时议题里的, 翻出窗口的旧消息在群流里找不到
  const url =
    typeof p.url === "string" && p.url.startsWith(HOME)
      ? p.url
      : p.channel
        ? CHAT_HASH + encodeURIComponent(p.channel) + (p.seq > 0 ? "/" + p.seq : "")
        : HOME;
  const silent = p.silent === true;
  await self.registration.showNotification(p.title || DEFAULT_TITLE, {
    body: p.body || "",
    tag: p.tag || DEFAULT_TITLE,
    renotify: Boolean(p.tag) && !silent,
    silent,
    data: { url, seq: p.seq, channel: p.channel },
    // 群消息才有按钮; 带 url 的 (Agent GUI 审批, 跳转目标) 只能点开
    ...(p.channel && !p.url ? { actions: CHAT_ACTIONS } : {}),
  });
}

// 点了 回复 (浏览器支持就地输入时带正文) 或 标为已读: 给页面的消息; 不支持就地输入的回复键当作点开
function actionOf(event) {
  const d = event.notification.data || {};
  const text = typeof event.reply === "string" ? event.reply.trim() : "";
  if (!d.channel) return null;
  if (event.action === ACT_READ || (event.action === ACT_REPLY && text))
    return {
      t: PUSH_ACTION,
      act: event.action,
      channel: d.channel,
      seq: d.seq,
      text,
    };
  return null;
}

async function onClick(event) {
  event.notification.close();
  const url = new URL(
    (event.notification.data && event.notification.data.url) || HOME,
    self.location.origin,
  ).href;
  const act = actionOf(event);
  const list = await windows();
  const win = list.find((c) => new URL(c.url).origin === self.location.origin);
  // 有页面开着就让它在后台做, 不抢焦点; 没有就打开那个会话再交给它
  if (act && win) return void win.postMessage(act);
  if (!win) {
    const opened = await self.clients.openWindow(url);
    if (act && opened) opened.postMessage(act);
    return;
  }
  await win.focus();
  // 群消息交给页面打开: 它会先进群所在的项目
  if (event.notification.data && event.notification.data.channel)
    return void win.postMessage({ t: "open", url });
  try {
    await win.navigate(url);
  } catch {
    // 不受本 SW 控制的窗口不能 navigate, 交给页面自己跳
    win.postMessage({ t: "open", url });
  }
}

self.addEventListener("push", (event) => event.waitUntil(onPush(event)));
self.addEventListener("notificationclick", (event) =>
  event.waitUntil(onClick(event)),
);
