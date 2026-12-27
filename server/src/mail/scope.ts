import type { Envelope } from "@hx-aioa/protocol";
import type { Core } from "../core";

/**
 * 一批收信 (#2021) 在 Hub 里逐封串行处理时共用的东西: 这批信的去重键 (第一封时一次取齐旧信与转发记录),
 * 取到的结果 (进一封改一封), 以及攒着的最后一帧预览 (批末才发, 卡上是全批封数)。
 * 按 Core 记, 同一时刻最多一批; 批外的信 (回落直进) 只在自己的去重键在批里时才用这里的结果。
 */
export type MailScope = {
  dedupes: ReadonlySet<string>;
  peek?: Promise<Map<string, Envelope | null> | null>;
  fwd?: Promise<Set<string> | null>;
  frame?: () => void;
};

const scopes = new WeakMap<Core, MailScope>();

export const mailScope = (core: Core): MailScope | undefined => scopes.get(core);

/** 在一批里跑 fn: 期间的预览帧只留最后一帧, 跑完 (含失败) 发出去。 */
export async function inMailScope<T>(core: Core, dedupes: string[], fn: () => Promise<T>): Promise<T> {
  const s: MailScope = { dedupes: new Set(dedupes) };
  scopes.set(core, s);
  try {
    return await fn();
  } finally {
    if (scopes.get(core) === s) scopes.delete(core);
    s.frame?.();
  }
}
