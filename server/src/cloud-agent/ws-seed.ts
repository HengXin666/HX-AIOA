import type { CloudAgentWorkspace } from "@hx-aioa/protocol";

// 刚读过的工作区快照 (#2040): 调度接入一次里 本地锁定检查 / 找人 / 移组改名 各读一次整份 /workspace (约 360 KB, 都在主 Hub 里等);
// 前两次共用一次读, 移组改名的第一次提交拿这份当基线 (带 rev 提交, 落后网关拒, retryStale 照旧重读重放), 省掉两次整份读
const SEED_MS = 15_000;
const seeds = new WeakMap<object, Map<string, { ws: CloudAgentWorkspace; at: number }>>();

/** 记下 svc 刚读到的这个网关的快照, 下一次改分组的第一次提交用它当基线。 */
export function seedWorkspace(svc: object, gateway: string, ws: CloudAgentWorkspace, now = Date.now()): void {
  let m = seeds.get(svc);
  if (!m) seeds.set(svc, (m = new Map()));
  m.set(gateway, { ws, at: now });
}

/** 取走 (只用一次) 还新鲜的快照; 没有或过期给 undefined, 调用方照旧去读。 */
export function takeSeed(svc: object, gateway: string, now = Date.now()): CloudAgentWorkspace | undefined {
  const m = seeds.get(svc);
  const hit = m?.get(gateway);
  if (!hit) return undefined;
  m!.delete(gateway);
  return now - hit.at <= SEED_MS ? hit.ws : undefined;
}
