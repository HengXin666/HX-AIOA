import { NOTIFY_ALL_SETTING, PATH_ME_NOTIFY, PATH_SETTINGS, type ChatMeta, type NotifyMode, type NotifyPut } from "@hx-aioa/protocol";
import { useMemo, useSyncExternalStore } from "react";
import { api, authChanged, currentUser } from "./auth";
import { chats, type Message } from "./chats";
import { Emitter } from "./emitter";
import { link } from "./link";
import { notifyView, type NotifyView } from "./notify-model";
import { projectBadges, useProjects, type ProjectBadge } from "./projects";

// 提醒 (#259) 的状态与写接口; 判定在 notify-model.ts
export * from "./notify-model";

/** PUT /me/notify: target 为群 channel 或 domainTarget(域 id); mode 为 null 时删掉这一层, 跟上一级。结果随 chat_sync / projects 帧回来。 */
export const setNotify = (target: string, mode: NotifyMode | null): Promise<NotifyPut> =>
  api<NotifyPut>(PATH_ME_NOTIFY, { method: "PUT", body: JSON.stringify({ target, mode } satisfies NotifyPut) });

// 个人设置 "所有消息都提醒": 首次订阅时读一次, 之后跟 settings 帧
class NotifyAll {
  readonly changed = new Emitter<void>();
  value = false;
  private started = false;

  get = (): boolean => {
    this.start();
    return this.value;
  };

  async set(on: boolean): Promise<void> {
    const prev = this.value;
    this.adopt({ [NOTIFY_ALL_SETTING]: on });
    try {
      await api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify({ [NOTIFY_ALL_SETTING]: on }) });
    } catch (e) {
      this.adopt({ [NOTIFY_ALL_SETTING]: prev });
      throw e;
    }
  }

  private start(): void {
    if (this.started || !currentUser()) return;
    this.started = true;
    void api<{ settings?: Record<string, unknown> }>(PATH_SETTINGS).then(
      (r) => this.adopt(r?.settings ?? {}),
      () => undefined,
    );
    link.frames.on((f) => {
      if (f.t === "settings" && f.settings && typeof f.settings === "object") this.adopt(f.settings as Record<string, unknown>);
    });
    authChanged.on((u) => {
      if (!u) this.adopt({ [NOTIFY_ALL_SETTING]: false });
    });
  }

  private adopt(settings: Record<string, unknown>): void {
    if (!(NOTIFY_ALL_SETTING in settings)) return;
    const v = settings[NOTIFY_ALL_SETTING] === true;
    if (v === this.value) return;
    this.value = v;
    this.changed.emit();
  }
}

export const notifyAll = new NotifyAll();
export const useNotifyAll = (): boolean => useSyncExternalStore((fn) => notifyAll.changed.on(fn), notifyAll.get);

const useChatSnap = () => useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);

/** 当前账号的提醒判定, 群资料, 项目视图, 全局设置任一变化重算。 */
export function useNotifyView(): NotifyView {
  const { chats: list } = useChatSnap();
  const { view } = useProjects();
  const all = useNotifyAll();
  const user = currentUser();
  return useMemo(() => notifyView({ view, chats: list, all, me: { uid: user?.id ?? "", owner: user?.role === "owner" } }), [view, list, all, user]);
}

// 本地有的消息里数; 没缓存时只有最后一条
const messagesOf = (c: ChatMeta, last: Message | undefined): readonly Message[] => chats.thread(c.channel)?.items ?? (last ? [last] : []);

/** 每个项目节点 (含私聊与未归类) 的 {unread, alerts}。 */
export function useProjectBadges(): ReadonlyMap<string, ProjectBadge> {
  const snap = useChatSnap();
  const { view } = useProjects();
  const nv = useNotifyView();
  return useMemo(() => projectBadges(view, snap.chats, (c) => nv.badge(c, messagesOf(c, snap.last[c.channel]))), [view, snap, nv]);
}
