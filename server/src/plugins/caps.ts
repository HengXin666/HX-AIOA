import { L2A_CAPS } from "@hx-aioa/protocol";
import type { Core } from "../core";

// 内核按能力取插件服务 (#1912): 能力登记在协议 L2A_CAPS (与 L2A_TENANCY 同属这次部署的登记), 内核只认能力名, 不点名插件

/** 实现这个能力的插件服务: 给了 uid 要这个账号启用了它, 不给要有账号启用; 没有或没启用给 undefined。单测的最小 Core 可能没有插件宿主。 */
export function capOn<T>(core: Core, cap: string, uid?: string): T | undefined {
  const id = L2A_CAPS[cap];
  return id && core.l2a?.on?.(id, uid) ? (core.l2a.get(id) as T) : undefined;
}

/** 实现这个能力的插件服务, 不看启用 (插件自己外包出去的回调回到 Hub 时用)。 */
export function capOf<T>(core: Core, cap: string): T | undefined {
  const id = L2A_CAPS[cap];
  return id ? (core.l2a.get(id) as T) : undefined;
}
