import { HXOA_PLUGIN } from "@hx-aioa/protocol";
import type { Core } from "../src/core";
import type { GrantPoint } from "../src/ctx/grant-points";
import { GRANT_ASPECTS } from "../src/hxoa/grant-link";
import type { HxoaHub } from "../src/hxoa/plugin";

/** 单测里的插件宿主: 只挂 hxoa 一个插件, 切面绑上这个 hub 与 core (同 PluginHost.aspects)。 */
export function hxoaHost(hub: HxoaHub, core: () => Core, on = () => true) {
  return {
    get: () => hub,
    aspects: (point: GrantPoint) => {
      const a = GRANT_ASPECTS[point] as ((...x: unknown[]) => Promise<unknown>) | undefined;
      return a && on() ? [{ plugin: HXOA_PLUGIN, run: (input: unknown, next: unknown) => a(hub, { point, input }, next, { core } as never) }] : [];
    },
  };
}
