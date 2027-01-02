import { DEPLOY_HAS_KEYS, PATH_DEPLOY_CAPS, deployCapsCore, deployTargetOf, type DeployCaps, type DeployHas } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import { CODE_FORBIDDEN, GET } from "./constants";
import { OWNER, route, type Core, type Principal, type Route } from "./core";
import type { Env } from "./env";
import { fail, json } from "./http";

// 部署能力表 (#1480): 切点 deploy.caps, core: 是协议 deployCapsCore; CF 专属功能经 capOn 读它, 不写 if (docker)
const ERR_DEPLOY_OWNER = "只有部署主人能看部署信息";

export const deployHas = (env: Env): DeployHas => Object.fromEntries(DEPLOY_HAS_KEYS.map((k) => [k, Boolean(env[k])]));

export const deployCaps = (core: Core): Promise<DeployCaps> =>
  aop.run(core, "deploy.caps", { target: deployTargetOf(core.env.DEPLOY_TARGET), has: deployHas(core.env) }, async (x) => deployCapsCore(x.target, x.has));

export const capOn = async (core: Core, id: string): Promise<boolean> => (await deployCaps(core)).caps.some((c) => c.id === id && c.on);

// 母号令牌 (没有账号) 或母号账号; 子号在自己的 Hub 里也是 owner, 要排除
export const deployOwner = (who: Principal) => who.owner && (!who.user || who.user.role === "owner");

export const DEPLOY_ROUTES: Route[] = [route(GET, PATH_DEPLOY_CAPS, OWNER, async (c) => (deployOwner(c.who) ? json(await deployCaps(c.core)) : fail(403, ERR_DEPLOY_OWNER, CODE_FORBIDDEN)))];
