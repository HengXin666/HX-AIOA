import { DM_PREFIX, evCursor, type Envelope } from "@hx-aioa/protocol";
import { link as hashOf, parseLoc, type Loc } from "../app/router";
import { currentUser } from "./auth";
import {
  chats,
  groupOf,
  textOf,
  titleOf,
  type Message,
} from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";
import { notifyAll, notifyView } from "./notify";
import {
  ACT_READ,
  CHAT_ACTIONS,
  alertKind,
  alertText,
  claimPush,
  pushAction,
  type PushAction,
} from "./page-alert-model";
import { projectKeyOf, projects } from "./projects";
import { knownMounts } from "./slots";
import { carrierOf } from "./space-mounts";

// 页面开着时的新消息提醒 (#416): 前台在别的会话出横幅, 后台弹系统通知; 判定在 page-alert-model.ts
export * from "./page-alert-model";

const STORAGE_SYSTEM = "hx-page-notify";
const GRANTED = "granted";
const CLAIM = "push-claim";
const OPEN = "open";

export type Banner = {
  channel: string;
  seq: number;
  title: string;
  body: string;
  avatar?: string;
};

const permission = (): NotificationPermission | "unsupported" =>
  typeof Notification === "undefined" ? "unsupported" : Notification.permission;
const front = (): boolean =>
  document.visibilityState === "visible" && document.hasFocus();

// 正开着的会话; 插件空间接管的群 (#2284) 在那个插件页开着时也算开着
const openChat = (loc: Loc, channel: string): string | null => {
  if (loc.area === "chat") return loc.path[0] ?? null;
  const carrier = loc.area === "plugins" ? carrierOf(chats.meta(channel)?.view, knownMounts("space.page")) : undefined;
  return carrier && carrier === loc.path[0] ? channel : null;
};

class PageAlert {
  readonly changed = new Emitter<void>();
  readonly banners = new Emitter<Banner>();
  private seen = 0;
  private attached = 0;

  /** 用户要不要系统通知: 没选过时跟浏览器授权走 (开过 Web Push 的默认开)。 */
  wanted = (): boolean => {
    const v = localStorage.getItem(STORAGE_SYSTEM);
    return v === null ? permission() === GRANTED : v === "1";
  };
  systemOn = (): boolean => this.wanted() && permission() === GRANTED;
  permission = permission;

  /** 设置页开关: 打开时在这次点击里申请权限, 拒绝了返回 false。 */
  async setSystem(on: boolean): Promise<boolean> {
    let ok = false;
    if (on && permission() !== "unsupported")
      ok =
        (Notification.permission === "default"
          ? await Notification.requestPermission()
          : Notification.permission) === GRANTED;
    localStorage.setItem(STORAGE_SYSTEM, ok ? "1" : "0");
    this.changed.emit();
    return ok;
  }

  attach(): () => void {
    this.attached++;
    const offFrames = link.frames.on((f) => {
      if (f.t === "ev" && f.ev) this.onEvent(f.ev as Envelope);
    });
    const sw =
      typeof navigator !== "undefined" ? navigator.serviceWorker : undefined;
    const onSw = (e: MessageEvent) => this.onSwMessage(e);
    sw?.addEventListener("message", onSw);
    sw?.startMessages();
    return () => {
      this.attached--;
      offFrames();
      sw?.removeEventListener("message", onSw);
    };
  }

  /** 进那个会话: 不在当前项目时先进它所在的项目, 再改路由。 */
  /** 进会话; 给了 seq 就定位到那条 (#34479, 议题里的由会话页的 revealMsg 换进议题)。 */
  open(channel: string, seq?: number): void {
    window.focus();
    const { view, current } = projects.snapshot();
    const key = projectKeyOf(view, channel);
    if (key !== current) projects.enter(key);
    location.hash = seq ? hashOf("chat", channel, String(seq)) : hashOf("chat", channel);
  }

  private onEvent(ev: Envelope): void {
    // 同一条重发 (重连补拉) 只提醒一次
    // 按 evCursor (#1463): 原地落定的回合卡 seq 不变, rev 更大, 同改前换新 seq 时一样提醒一次
    const at = evCursor(ev);
    if (at <= this.seen) return;
    this.seen = at;
    const channel = groupOf(ev);
    if (!channel || ev.kind === "metric") return;
    const m: Message = ev;
    const uid = currentUser()?.id ?? "";
    const nv = notifyView({
      view: projects.snapshot().view,
      chats: chats.snapshot().chats,
      all: notifyAll.get(),
      me: { uid, owner: currentUser()?.role === "owner" },
    });
    const loc = parseLoc(location.hash);
    const kind = alertKind({
      channel,
      mine: Boolean(uid) && m.by === uid,
      deleted: Boolean(m.deleted),
      alerts: nv.alerts(channel, m),
      mode: nv.modeOf(channel),
      ts: m.ts,
      now: Date.now(),
      open: openChat(loc, channel),
      front: front(),
      system: this.systemOn(),
    });
    if (kind === "none") return;
    const meta = chats.meta(channel);
    const { title, body } = alertText(
      meta ? titleOf(meta) : channel,
      m.source.name ?? "",
      textOf(m),
      channel.startsWith(DM_PREFIX),
    );
    if (kind === "banner")
      return this.banners.emit({
        channel,
        seq: ev.seq,
        title,
        body,
        ...(meta?.avatar ? { avatar: meta.avatar } : {}),
      });
    void this.system(channel, title, body, ev.seq);
  }

  // 与 SW 推送同 tag: 同一会话只留最新一条; 有 SW 时由它弹, 才能带 回复 / 标为已读 键
  private async system(
    channel: string,
    title: string,
    body: string,
    seq: number,
  ): Promise<void> {
    const reg = await navigator.serviceWorker
      ?.getRegistration()
      .catch(() => undefined);
    if (reg)
      return reg.showNotification(title, {
        body,
        tag: channel,
        data: { url: `/${hashOf("chat", channel, String(seq))}`, seq, channel },
        actions: CHAT_ACTIONS,
      } as NotificationOptions);
    const n = new Notification(title, { body, tag: channel });
    n.onclick = () => {
      n.close();
      this.open(channel, seq);
    };
  }

  private onSwMessage(e: MessageEvent): void {
    const d = e.data as { t?: unknown; url?: unknown } | null;
    if (d?.t === CLAIM)
      return void e.ports[0]?.postMessage(
        this.attached > 0 &&
          claimPush(d, { system: this.systemOn(), seen: this.seen }),
      );
    const act = pushAction(d);
    if (act) return void this.onPushAction(act);
    // 点通知: 群消息先进群所在的项目; 别的 (SW 不能 navigate 不受它控制的窗口) 由页面自己跳
    if (d?.t === OPEN && typeof d.url === "string") {
      const hash = new URL(d.url, location.origin).hash;
      const loc = parseLoc(hash);
      if (loc.area === "chat" && loc.path[0]) return this.open(loc.path[0], Number(loc.path[1]) || undefined);
      location.hash = hash;
    }
  }

  // 通知上的 回复 / 标为已读 (#416): SW 没有登录态, 交给开着的页面做; 刚打开的页面等连上再发
  private async onPushAction(a: PushAction): Promise<void> {
    if (a.act === ACT_READ) return chats.markRead(a.channel, a.seq);
    if (link.state !== "online")
      await new Promise<void>((done) => {
        const off = link.states.on((s) => {
          if (s !== "online") return;
          off();
          done();
        });
      });
    chats.send(a.channel, a.text);
  }
}

export const pageAlert = new PageAlert();
