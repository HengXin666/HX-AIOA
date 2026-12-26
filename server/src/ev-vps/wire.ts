import type { StatOp } from "../store-stat";

// Hub 与 ev-store 服务 (services/ev-store, #1649) 之间的 HTTP 契约
export const PATH_CALL = "/v1/call";
export const PATH_FILL = "/v1/fill";
export const PATH_HEALTH = "/healthz";
/** 一次切点调用: min 是 Hub 见过的最大号, 写之前新号抬到它之后。 */
export type EvCall = { point: string; in: unknown; min?: number };
/** stat: 写在议题汇总上的副作用, Hub 照做。 */
export type EvResult = { out: unknown; stat?: StatOp[] } | { err: string };
