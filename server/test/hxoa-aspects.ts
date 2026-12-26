import { HXOA_PLUGIN } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import type { GrantAdvices, GrantPoint } from "../src/ctx/grant-points";
import { GRANT_ASPECTS } from "../src/hxoa/grant-link";
import { WS_GRANT_ASPECTS } from "../src/hxoa/grant-ws";
import { KB_ASPECTS } from "../src/hxoa/kb";
import { LOGICAL_ASPECTS } from "../src/hxoa/logical";
import type { HxoaHub } from "../src/hxoa/plugin";
import { PROVISION_ASPECTS } from "../src/hxoa/provision";
import { REPO_ASPECTS } from "../src/hxoa/repo";
import { ARCHIVE_ASPECTS, SESSION_ASPECTS } from "../src/hxoa/session";

type Plug = { id: string; svc: unknown; aspects: GrantAdvices<any> };

/** 单测里的插件宿主: 挂给定的几个插件, 按 id 排, 切面绑上各自的服务与 core (同 PluginHost.aspects)。 */
export function aspectHost(core: () => Core, plugs: Plug[], on = () => true) {
  const sorted = [...plugs].sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    get: (id: string) => plugs.find((p) => p.id === id)?.svc,
    on: (_id: string, _uid?: string) => on(),
    aspects: (point: GrantPoint) =>
      on()
        ? sorted.flatMap((p) => {
            const a = p.aspects[point] as ((...x: unknown[]) => Promise<unknown>) | undefined;
            return a ? [{ plugin: p.id, run: (input: unknown, next: unknown) => a(p.svc, { point, input }, next, { core } as never) }] : [];
          })
        : [],
  };
}

export const HXOA_ASPECTS: GrantAdvices<HxoaHub> = { ...GRANT_ASPECTS, ...LOGICAL_ASPECTS, ...SESSION_ASPECTS, ...ARCHIVE_ASPECTS, ...REPO_ASPECTS, ...KB_ASPECTS, ...PROVISION_ASPECTS, ...WS_GRANT_ASPECTS };

/** 只挂 hxoa 一个插件。 */
export const hxoaHost = (hub: HxoaHub, core: () => Core, on = () => true) => aspectHost(core, [{ id: HXOA_PLUGIN, svc: hub, aspects: HXOA_ASPECTS }], on);
