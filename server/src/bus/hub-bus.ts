import { USER_HUB_PREFIX } from "../accounts/constants";
import { HUB_NAME } from "../constants";
import type { HubStub } from "../ctx/agents-route";
import type { Env } from "../env";
import { WATCHER_NAME } from "../hxoa/watch-core";

// #1672: 全仓唯一寻址 DO 与接 WS 的地方 (Worker 入口的重试与分拍在 worker-hub.ts, 寻址仍调这里); 主 Hub 名 HUB_NAME 与 Watcher 名 WATCHER_NAME 只在这里变成 id
type HubEnv = Pick<Env, "HUB">;
type WatchEnv = Pick<Env, "HXOA_WATCH">;

export type HubNs = { idFromName(name: string): DurableObjectId; get(id: DurableObjectId): HubStub };
export type WsHost = Pick<DurableObjectState, "acceptWebSocket" | "getWebSockets">;

export const mainHubId = (env: HubEnv): DurableObjectId => env.HUB.idFromName(HUB_NAME);
/** Worker 入口拿主 Hub 存根 (bus/worker-hub 的 hubStub 换存根重试时也走这里)。 */
export const mainStub = (ns: HubNs): HubStub => ns.get(ns.idFromName(HUB_NAME));
export const mainHub = (env: HubEnv) => env.HUB.get(mainHubId(env));
export const userHubId = (env: HubEnv, userId: string): DurableObjectId => env.HUB.idFromName(USER_HUB_PREFIX + userId);
export const userHub = (env: HubEnv, userId: string) => env.HUB.get(userHubId(env, userId));
export const watcherId = (env: WatchEnv): DurableObjectId | undefined => env.HXOA_WATCH?.idFromName(WATCHER_NAME);
export const watcher = (env: WatchEnv) => (env.HXOA_WATCH ? env.HXOA_WATCH.get(env.HXOA_WATCH.idFromName(WATCHER_NAME)) : undefined);
export const isMainHub = (ctx: { readonly id: DurableObjectId }, env: HubEnv): boolean => mainHubId(env).equals(ctx.id);

/** 只用休眠 API 接 WS (AGENTS.md 第 6 节), tags 原样交给 CF。 */
export function acceptWs(host: Pick<DurableObjectState, "acceptWebSocket">, server: WebSocket, tags: string[]): void {
  host.acceptWebSocket(server, tags);
}
