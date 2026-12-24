import type { CtxProvisionStep } from "@hx-aioa/protocol";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { ghOn } from "./gate";
import type { GhHub } from "./hub";

const step = (ok: boolean, note: string): CtxProvisionStep => ({ id: "github", ok, note });

const lower = (s: string) => s.toLowerCase();
const named = (list: readonly string[] | undefined, repo: string) => !!list?.some((r) => lower(r) === lower(repo));
const without = (list: readonly string[] | undefined, repo: string) => (list ?? []).filter((r) => lower(r) !== lower(repo));

/**
 * 放行开通的仓库 (#1212): 颁发人授权了 GitHub, 令牌看得到它且不在允许的仓库里就加进 rules.repos (从 deny 里拿掉); check 只核验。
 * 令牌看不到 (GitHub 上还没建, 开通时 init 并挂好了 origin): 只有 owner 是授权账号本人才按名字预先放行 (#1327: 这个名字只有他能建, 别人抢注不了);
 * 别人名下的不放, 免得别人以后建了同名仓库, AIOA 拿接入人的令牌去操作它。开通放的都记一笔, drop 只收这些。主人明确禁用过 (在 deny 里) 的不替他放行。
 */
async function allowRepo(core: Core, hub: GhHub, uid: string, repo: string, check: boolean): Promise<CtxProvisionStep> {
  const svc = hub.of(uid);
  const auth = svc.auth();
  if (!auth || !ghOn(core, uid)) return step(false, "接入人还没在 GitHub 授权插件里授权, AIOA 代办 issue 用不了这个仓库");
  const hit = (await svc.repos(true)).find((r) => lower(r.repo) === lower(repo));
  if (!hit) {
    const rules = svc.store.rules();
    const later = `GitHub 上还没有 ${repo} 或令牌看不到它; 建好仓库 (或给令牌授权) 后代办 issue 直接可用`;
    if (named(rules.deny, repo)) return step(false, `${repo} 被接入人禁用过, 不替他放行`);
    if (named(rules.repos, repo)) return step(true, `已预先放行 ${repo}: ${later}`);
    const own = !!auth.login && lower(repo.split("/")[0] ?? "") === lower(auth.login);
    if (!own) return step(false, `${repo} 在 GitHub 上看不到, 又不在授权账号 ${auth.login || "(未知)"} 名下, 不按名字预先放行; 建好并授权后重跑开通`);
    if (check) return step(false, `${repo} 没放行; ${later}`);
    svc.store.setRules({ ...rules, repos: [...(rules.repos ?? []), repo] });
    svc.store.markProvisioned(repo, true);
    return step(true, `已预先放行 ${repo}: ${later}`);
  }
  if (hit.allowed) return step(true, `${hit.repo} 已在允许的仓库里`);
  if (check) return step(false, `${hit.repo} 不在允许的仓库里`);
  const rules = svc.store.rules();
  svc.store.setRules({ ...rules, repos: [...(rules.repos ?? []), hit.repo], ...(rules.deny ? { deny: rules.deny.filter((d) => d !== hit.repo) } : {}) });
  svc.store.markProvisioned(hit.repo, true);
  return step(true, `已放行 ${hit.repo}`);
}

/**
 * drop (#1327): 收开通记过账的放行; 记账之前开通预先放行的 (GitHub 上至今看不到) 也收, 指向不存在仓库的放行留着没用。
 * 接入人自己加的, GitHub 上真有的照旧。
 */
async function dropRepo(hub: GhHub, uid: string, repo: string): Promise<CtxProvisionStep> {
  const svc = hub.of(uid);
  const rules = svc.store.rules();
  if (!named(rules.repos, repo)) return step(true, `${repo} 不在放行表里`);
  const mine = named(svc.store.provisioned(), repo);
  const ghost = !mine && !!svc.auth() && !(await svc.repos(true)).some((r) => lower(r.repo) === lower(repo));
  if (!mine && !ghost) return step(true, `${repo} 的放行不是开通加的, 不动`);
  svc.store.setRules({ ...rules, repos: without(rules.repos, repo) });
  svc.store.markProvisioned(repo, false);
  return step(true, `已收回开通放行的 ${repo}`);
}

/** 切点 agent.workspace.provision 上 GitHub 授权插件的一层: 先 next, 给了仓库才补 GitHub 这一项。 */
export const GH_PROVISION_ASPECTS: GrantAdvices<GhHub> = {
  "agent.workspace.provision": async (hub, jp, next, ctx) => {
    const out = await next();
    const { grant, req } = jp.input;
    if (!req.repo) return out;
    // 前面的工作区与映射已写下; GitHub 这项出错只标 ✗ 带原因, 不让整次开通报错留下半截 (#1212)
    const gh = await (req.drop ? dropRepo(hub, grant.uid, req.repo) : allowRepo(ctx.core() as Core, hub, grant.uid, req.repo, !!req.check)).catch((e: unknown) => step(false, `读 GitHub 失败: ${e instanceof Error ? e.message : String(e)}; 重跑开通会再试`));
    return { ...out, steps: [...out.steps, gh] };
  },
};
