import { DM_PREFIX, type Envelope } from "@hx-aioa/protocol";
import { link as hashOf, parseLoc } from "../app/router";
import { currentUser } from "./auth";
import {
  chats,
  groupOf,
  mentionsMe,
  textOf,
  titleOf,
  type Message,
} from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";
import { notifyAll, notifyView } from "./notify";
import { alertKind, alertText, claimPush } from "./page-alert-model";
import { projectKeyOf, projects } from "./projects";

// 页面开着时的新消息提醒 (#416): 前台在别的会话出横幅, 后台弹系统通知; 判定在 page-alert-model.ts
export * from "./page-alert-model";

const STORAGE_SYSTEM = "hx-page-notify";
const GRANTED = "granted";
const CLAIM = "push-claim";
const OPEN = "open";

export type Banner = {
  channel: string;
  title: string;
  body: string;
  avatar?: string;
};

const permission = (): NotificationPermission | "unsupported" =>
  typeof Notification === "undefined" ? "unsupported" : Notification.permission;
const front = (): boolean =>
  document.visibilityState === "visible" && document.hasFocus();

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
  open(channel: string): void {
    window.focus();
    const { view, current } = projects.snapshot();
    const key = projectKeyOf(view, channel);
    if (key !== current) projects.enter(key);
    location.hash = hashOf("chat", channel);
  }

  private onEvent(ev: Envelope): void {
    // 同一条重发 (重连补拉) 只提醒一次
    if (ev.seq <= this.seen) return;
    this.seen = ev.seq;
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
      mentioned: mentionsMe(m),
      ts: m.ts,
      now: Date.now(),
      open: loc.area === "chat" ? (loc.path[0] ?? null) : null,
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
        title,
        body,
        ...(meta?.avatar ? { avatar: meta.avatar } : {}),
      });
    // 与 SW 推送同 tag: 同一会话只留最新一条
    const n = new Notification(title, { body, tag: channel });
    n.onclick = () => {
      n.close();
      this.open(channel);
    };
  }

  private onSwMessage(e: MessageEvent): void {
    const d = e.data as { t?: unknown; url?: unknown } | null;
    if (d?.t === CLAIM)
      return void e.ports[0]?.postMessage(
        this.attached > 0 &&
          claimPush(d, { system: this.systemOn(), seen: this.seen }),
      );
    // SW 不能 navigate 不受它控制的窗口时, 由页面自己跳
    if (d?.t === OPEN && typeof d.url === "string")
      location.hash = new URL(d.url, location.origin).hash;
  }
}

export const pageAlert = new PageAlert();
