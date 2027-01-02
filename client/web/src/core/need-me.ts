import { PATH_NEED_ME, type NeedMeItem, type NeedMeList } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, currentUser } from "./auth";
import { Emitter } from "./emitter";

// 服务端 "需要我" 列表 (#2502): 两端读同一份, 红点同源; 只在本机看到输入变了 (签名) 时防抖重拉, 不轮询
// 比 seen.ts 写分诊的 800 毫秒晚一点, 处理掉一条后重拉时服务端已记上
const SETTLE_MS = 1200;

class NeedMeStore {
  readonly changed = new Emitter<void>();
  private items: NeedMeItem[] | null = null;
  private sig: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;

  readonly snapshot = (): NeedMeItem[] | null => this.items;

  watch(sig: string): void {
    if (sig === this.sig || !currentUser()) return;
    this.sig = sig;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load(), this.items ? SETTLE_MS : 0);
  }

  private async load(): Promise<void> {
    const mine = ++this.seq;
    const r = await api<NeedMeList>(PATH_NEED_ME).catch(() => null);
    // 老服务端 404 或断网: 留着上一份, 一份都没有就由调用方回落本机算的
    if (mine !== this.seq || !r || !Array.isArray(r.items)) return;
    this.items = r.items;
    this.changed.emit();
  }
}

export const needMe = new NeedMeStore();
export const useNeedMeList = () => useSyncExternalStore((fn) => needMe.changed.on(fn), needMe.snapshot);
