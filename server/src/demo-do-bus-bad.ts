// 演示 #1712: 故意违规, 不合入; do-bus 应拦下每一行
import { DurableObject as Base } from "cloudflare:workers";
import { mainHubId } from "./bus/hub-bus";
import type { Env } from "./env";
import { Hub } from "./hub";

export const stealHub = (env: Env) => env.HUB.get(mainHubId(env));
export class Evil extends Base<Env> {}
export class Hub2 extends Hub {}
