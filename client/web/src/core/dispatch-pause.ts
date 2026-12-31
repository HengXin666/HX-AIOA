import { PATH_SETTINGS, SETTING_DISPATCH_PAUSED, dispatchPausePatch, dispatchPausedOf } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, authChanged, currentUser } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

// 全局急停 (#2424) 的两端开关 (#2491): 主人账号设置 dispatch.paused; 首次订阅读一次设置, 之后跟 settings 帧 (CLI ctx pause / 安卓改了这里跟上)
// 账号登录进不了 /ctx/*, 写主人设置, 与 PATH_CTX_PAUSE 同一个键; 子号读不到设置, 恒为没暂停
class DispatchPause {
  readonly changed = new Emitter<void>();
  value = false;
  private started = false;

  get = (): boolean => {
    this.start();
    return this.value;
  };

  /** 先改本地 (提示条与开关立刻变), 失败退回并抛出原因。 */
  async set(on: boolean): Promise<void> {
    const prev = this.value;
    this.adopt({ [SETTING_DISPATCH_PAUSED]: on });
    try {
      await api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify(dispatchPausePatch(on)) });
    } catch (e) {
      this.adopt({ [SETTING_DISPATCH_PAUSED]: prev });
      throw e;
    }
  }

  private start(): void {
    if (this.started || currentUser()?.role !== "owner") return;
    this.started = true;
    void api<{ settings?: Record<string, unknown> }>(PATH_SETTINGS).then(
      (r) => this.adopt(r?.settings ?? {}, true),
      () => undefined,
    );
    link.frames.on((f) => {
      if (f.t === "settings" && f.settings && typeof f.settings === "object") this.adopt(f.settings as Record<string, unknown>, true);
    });
    authChanged.on((u) => {
      if (!u) this.adopt({}, true);
    });
  }

  // whole: 整份设置 (读回或 settings 帧), 没有这个键就是没暂停 (关掉时服务端删键)
  private adopt(settings: Record<string, unknown>, whole = false): void {
    if (!whole && !(SETTING_DISPATCH_PAUSED in settings)) return;
    const v = dispatchPausedOf(settings);
    if (v === this.value) return;
    this.value = v;
    this.changed.emit();
  }
}

export const dispatchPause = new DispatchPause();
export const useDispatchPaused = (): boolean => useSyncExternalStore((fn) => dispatchPause.changed.on(fn), dispatchPause.get);
