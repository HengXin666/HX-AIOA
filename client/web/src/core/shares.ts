import { PATH_SHARE, PATH_SHARE_ACCEPT, PATH_SHARE_DECLINE, PATH_SHARE_SHEET, PATH_SHARES, SHARE_SYNC, type Share, type ShareInvite, type ShareLists, type ShareRole, type ShareSheet, type ShareView } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, authChanged, fill } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

const JSON_HEADERS = { "content-type": "application/json" };
const EMPTY: ShareLists = { out: [], in: [] };
export type ShareTarget = { plugin: string; type: string; rid?: string };

const itemOf = (s: Share, path = PATH_SHARE) => fill(path, s.plugin, s.type, s.owner, s.rid, s.member);

/**
 * 共享与邀请 (#204, 对照安卓 share/ShareState.kt): 内核唯一的一套, 插件只能请求打开共享面板。
 * 列表第一次用到时拉, 收到 share_sync 重拉; 写操作完成后也重拉。
 */
class Shares {
  readonly changed = new Emitter<void>();
  // 打开内核共享面板的请求 (插件按钮, 命令 run.share, 插件详情页)
  readonly sheet = new Emitter<ShareTarget>();
  version = 0;
  lists: ShareLists = EMPTY;
  private asked = false;

  attach(): () => void {
    const off = link.frames.on((f) => f.t === SHARE_SYNC && this.asked && void this.pull());
    const offAuth = authChanged.on((u) => {
      if (u) return;
      this.lists = EMPTY;
      this.asked = false;
      this.bump();
    });
    return () => {
      off();
      offAuth();
    };
  }

  get(): ShareLists {
    if (!this.asked) {
      this.asked = true;
      void this.pull();
    }
    return this.lists;
  }

  async pull(): Promise<void> {
    try {
      this.lists = await api<ShareLists>(PATH_SHARES);
    } catch {
      // 拉不到不挡页面, 下次 share_sync 再试
    }
    this.bump();
  }

  /** 待我处理的邀请数 ("我" 页的角标)。 */
  inbox(): ShareView[] {
    return this.get().in.filter((s) => s.state === "pending");
  }

  /** 共享给我且已接受的, 只看某插件的某类资源。 */
  withMe(plugin: string, type?: string): ShareView[] {
    return this.get().in.filter((s) => s.state === "active" && s.plugin === plugin && (!type || s.type === type));
  }

  /** 我共享出去的 (含待接受)。 */
  mine(plugin: string, type?: string): ShareView[] {
    return this.get().out.filter((s) => s.plugin === plugin && (!type || s.type === type));
  }

  open(t: ShareTarget): void {
    this.sheet.emit(t);
  }

  loadSheet(plugin: string, type: string): Promise<ShareSheet> {
    return api<ShareSheet>(fill(PATH_SHARE_SHEET, plugin, type));
  }

  invite(inp: ShareInvite): Promise<void> {
    return this.act(api(PATH_SHARES, { method: "POST", body: JSON.stringify(inp), headers: JSON_HEADERS }));
  }

  /** 接受; 返回我有没有启用这个插件 (没启用的界面提示去启用)。 */
  async accept(s: Share): Promise<boolean> {
    const r = await api<{ enabled: boolean }>(itemOf(s, PATH_SHARE_ACCEPT), { method: "POST" });
    await this.pull();
    return r.enabled;
  }

  decline(s: Share): Promise<void> {
    return this.act(api(itemOf(s, PATH_SHARE_DECLINE), { method: "POST" }));
  }

  setRole(s: Share, role: ShareRole): Promise<void> {
    return this.act(api(itemOf(s), { method: "PATCH", body: JSON.stringify({ role }), headers: JSON_HEADERS }));
  }

  /** 所有者是撤销, 成员是退出。 */
  drop(s: Share): Promise<void> {
    return this.act(api(itemOf(s), { method: "DELETE" }));
  }

  private async act(p: Promise<unknown>): Promise<void> {
    try {
      await p;
    } finally {
      await this.pull();
    }
  }

  private bump(): void {
    this.version++;
    this.changed.emit();
  }
}

export const shares = new Shares();

export function useShares(): ShareLists {
  useSyncExternalStore((fn) => shares.changed.on(fn), () => shares.version);
  return shares.get();
}
