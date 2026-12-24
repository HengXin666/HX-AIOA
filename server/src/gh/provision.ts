import type { CtxProvisionStep } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { ghOn } from "./gate";
import type { GhHub } from "./hub";

const step = (ok: boolean, note: string): CtxProvisionStep => ({ id: "github", ok, note });

/** 放行开通的仓库 (#1212): 颁发人授权了 GitHub 且令牌看得到它, 不在允许的仓库里就加进 rules.repos (从 deny 里拿掉); check 只核验。 */
async function allowRepo(core: Core, hub: GhHub, uid: string, repo: string, check: boolean): Promise<CtxProvisionStep> {
  const svc = hub.of(uid);
  if (!svc.auth() || !ghOn(core, uid)) return step(false, "接入人还没在 GitHub 授权插件里授权, AIOA 代办 issue 用不了这个仓库");
  const hit = (await svc.repos(true)).find((r) => r.repo.toLowerCase() === repo.toLowerCase());
  if (!hit) return step(false, `接入人的 GitHub 令牌看不到 ${repo}, 请他在 GitHub 上给令牌授权这个仓库`);
  if (hit.allowed) return step(true, `${hit.repo} 已在允许的仓库里`);
  if (check) return step(false, `${hit.repo} 不在允许的仓库里`);
  const rules = svc.store.rules();
  svc.store.setRules({ ...rules, repos: [...(rules.repos ?? []), hit.repo], ...(rules.deny ? { deny: rules.deny.filter((d) => d !== hit.repo) } : {}) });
  return step(true, `已放行 ${hit.repo}`);
}

/** 切点 agent.workspace.provision 上 GitHub 授权插件的一层: 先 next, 给了仓库才补 GitHub 这一项。 */
export const GH_PROVISION_ASPECTS: GrantAdvices<GhHub> = {
  "agent.workspace.provision": async (hub, jp, next, ctx) => {
    const out = await next();
    const { grant, req } = jp.input;
    if (!req.repo) return out;
    return { ...out, steps: [...out.steps, await allowRepo(ctx.core() as Core, hub, grant.uid, req.repo, !!req.check)] };
  },
};
