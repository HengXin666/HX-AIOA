import type { OnboardResult } from "@hx-aioa/protocol";
import { Emitter } from "./emitter";

/**
 * 只显示一次的接入语与密钥 (#201): 接入 / 重新接入的结果按来源 (重新接入后不变) 记在本标签页的 sessionStorage,
 * 弹窗关掉, 群资料同步换了 keyId, 刷新页面都不丢; Agent 用新密钥报到, 主人点 "已发送", 移出 Agent 或关掉标签页后清掉。
 */
export type OneTime = { keyId: string; prompt: string; key: string; at: number };

const STORE = "aioa.onboard.v1";
const changed = new Emitter<void>();

function read(): Record<string, OneTime> {
  try {
    return JSON.parse(sessionStorage.getItem(STORE) ?? "{}") as Record<string, OneTime>;
  } catch {
    return {};
  }
}

// 快照要稳定 (useSyncExternalStore 按引用比较): 只在写入时换对象
let cache: Record<string, OneTime> | null = null;
const all = () => (cache ??= read());

function write(next: Record<string, OneTime>): void {
  cache = next;
  if (Object.keys(next).length) sessionStorage.setItem(STORE, JSON.stringify(next));
  else sessionStorage.removeItem(STORE);
  changed.emit();
}

export const oneTime = {
  /** 只认当前这把 key 的结果, 旧 key 的一律当没有。 */
  get(sourceId: string, keyId: string): OneTime | null {
    const v = all()[sourceId];
    return v && v.keyId === keyId ? v : null;
  },
  put(sourceId: string, r: OnboardResult): void {
    write({ ...all(), [sourceId]: { keyId: r.agent.keyId, prompt: r.prompt, key: r.key, at: Date.now() } });
  },
  drop(sourceId: string): void {
    if (!(sourceId in all())) return;
    const { [sourceId]: _gone, ...rest } = all();
    write(rest);
  },
  on: (fn: () => void) => changed.on(fn) as () => void,
};
