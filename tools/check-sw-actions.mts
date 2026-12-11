// 通知按钮自测: node --import tsx tools/check-sw-actions.mts; 在假 self 里跑 client/web/public/sw.js, 再把它发给页面的消息交给 pushAction
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { pushAction } from "../client/web/src/core/page-alert-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

type Shown = { title: string; opts: { actions?: { action: string; type?: string }[]; data: Record<string, unknown> } };
type Win = { url: string; visibilityState: string; posted: unknown[]; focused: number; postMessage: (m: unknown) => void; focus: () => Promise<void>; navigate: (u: string) => Promise<void> };
const ORIGIN = "https://aioa.example.com";
const win = (): Win => {
  const w: Win = { url: `${ORIGIN}/`, visibilityState: "hidden", posted: [], focused: 0, postMessage: (m) => w.posted.push(m), focus: async () => void w.focused++, navigate: async () => undefined };
  return w;
};

function load(list: Win[]) {
  const on: Record<string, (e: unknown) => void> = {};
  const shown: Shown[] = [];
  const opened: Win[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, fn: (e: unknown) => void) => (on[t] = fn),
    skipWaiting: () => undefined,
    clients: {
      claim: async () => undefined,
      matchAll: async () => list,
      openWindow: async (url: string) => {
        const w = { ...win(), url };
        opened.push(w);
        return w;
      },
    },
    registration: { showNotification: async (title: string, opts: Shown["opts"]) => void shown.push({ title, opts }) },
  };
  runInNewContext(readFileSync(new URL("../client/web/public/sw.js", import.meta.url), "utf8"), { self, URL, MessageChannel, setTimeout, clearTimeout });
  const fire = async (type: string, e: Record<string, unknown>) => {
    let job: Promise<unknown> = Promise.resolve();
    on[type]!({ ...e, waitUntil: (p: Promise<unknown>) => (job = p) });
    await job;
  };
  return { shown, opened, fire };
}

const push = (payload: unknown) => ({ data: { json: () => payload, text: () => "" } });
const click = (s: Shown, action: string, reply?: string) => ({ action, reply, notification: { data: s.opts.data, close: () => undefined } });

const a = load([]);
await a.fire("push", push({ title: "林", body: "v1.8 今晚发版", channel: "1105", seq: 42, tag: "1105" }));
const chat = a.shown[0]!;
ok(chat.opts.actions?.map((x) => x.action).join() === "reply,read" && chat.opts.actions[0]!.type === "text", "群消息通知带 回复 (就地输入) 与 标为已读");
await a.fire("push", push({ title: "审批", body: "要执行命令", seq: 7, tag: "gui", url: "/#/agent/gui/h/s" }));
ok(a.shown[1]!.opts.actions === undefined, "带 url 的通知只能点开");

const page = win();
const b = load([page]);
await b.fire("push", push({ title: "林", body: "v1.8 今晚发版", channel: "1105", seq: 42, tag: "1105" }));
const s = b.shown[0]!;
const acts = () => page.posted.filter((m) => pushAction(m));
await b.fire("notificationclick", click(s, "read"));
ok(JSON.stringify(pushAction(acts()[0])) === JSON.stringify({ act: "read", channel: "1105", seq: 42 }) && page.focused === 0, "标为已读交给后台页面, 不抢焦点");
await b.fire("notificationclick", click(s, "reply", "  收到 "));
ok(JSON.stringify(pushAction(acts()[1])) === JSON.stringify({ act: "reply", channel: "1105", seq: 42, text: "收到" }), "就地回复把正文交给页面");
await b.fire("notificationclick", click(s, "reply"));
ok(acts().length === 2 && page.focused === 1 && (page.posted.at(-1) as { t?: string; url?: string }).url === `${ORIGIN}/#/c/1105`, "浏览器不支持就地输入时回复键当作点开会话, 交给页面打开");

const c = load([]);
await c.fire("push", push({ title: "林", body: "x", channel: "1105", seq: 43, tag: "1105" }));
await c.fire("notificationclick", click(c.shown[0]!, "reply", "好"));
ok(c.opened[0]?.url === `${ORIGIN}/#/c/1105` && pushAction(c.opened[0].posted[0])?.act === "reply", "没有页面时打开那个会话再交给它");

ok(pushAction({ t: "push-action", act: "read", channel: "1105" }) === null, "标为已读没有 seq 不认");
ok(pushAction({ t: "push-action", act: "reply", channel: "1105", seq: 1, text: " " }) === null, "空回复不认");
ok(pushAction({ t: "open", act: "read", channel: "1105", seq: 1 }) === null, "别的消息不认");

console.log(`通知按钮自测通过 ${n} 项`);
// sw.js 问页面用的 MessageChannel 端口还挂着, 测完直接退出
process.exit(0);
