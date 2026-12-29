import { GH_PLUGIN_ID, GH_SERVICE } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.gh/plugin.json";
import { GITHUB_EVENT_HEADER } from "../adapters/github";
import { defineServerPlugin } from "../plugins/sdk/types";
import { GH_ROUTES } from "./api";
import { ghExpiryCheck } from "./expiry";
import { ghUsers } from "./gate";
import { GhHub } from "./hub";
import { GH_ASPECTS } from "./pr-comment";
import { GH_PR_READ_ASPECTS } from "./pr-read";
import { GH_PR_REVIEW_ASPECTS } from "./pr-review";
import { GH_PROVISION_ASPECTS } from "./provision";
import { ghNet } from "./net";
import { GH_CALL, GH_VIEW, actGh, renderGh } from "./view";
import type { GhService } from "./service";
import { HookFresh } from "../github/hook-fresh";
import { KV_GH_HOOK_SEEN, KV_GH_TODO_LINKED } from "../constants";
import { LinkedSnap } from "./linked-snap";
import { todoSvc } from "../plugins/todo-svc";

// webhook 健康的仓库定时对账跳过 (#1190); 每个 DO 一份
const freshOf = new WeakMap<object, HookFresh>();
const fresh = (storage: DurableObjectStorage) => freshOf.get(storage) ?? (freshOf.set(storage, new HookFresh(storage, KV_GH_HOOK_SEEN)), freshOf.get(storage)!);
// 关联了 issue 的待办快照 (#1405 P3): 待办 rev 没变不整组读 pdata; 每个 DO 一份
const snapOf = new WeakMap<object, LinkedSnap>();
const linkedSnap = (storage: DurableObjectStorage) => snapOf.get(storage) ?? (snapOf.set(storage, new LinkedSnap(storage, KV_GH_TODO_LINKED)), snapOf.get(storage)!);

/** service:gh.issues 的接口: 别的插件经 ctx.service 拿到的就是它。 */
export type GhIssues = Pick<GhService, "auth" | "token" | "call" | "withToken">;
import { SYNC_FAIL, dueTodoIssues, onGithubHook, syncTodoIssues } from "./todo-sync";

/** GitHub 授权: 每个账号自己的令牌加密存库 (#200), 给这个账号声明了 service:gh.issues 的插件代办 issue。 */
export const ghPlugin = defineServerPlugin({
  id: GH_PLUGIN_ID,
  manifest,
  create: (ctx) => {
    ghNet.use(ctx.fetch);
    return new GhHub(ctx.env, ctx.sql, ctx.core().users.ownerId());
  },
  routes: () => GH_ROUTES,
  cron: {
    // 只看授权了且启用了的账号; 没人授权时不调 GitHub
    halfHourly: async (hub, ctx) => {
      const core = ctx.core();
      const users = ghUsers(core);
      if (!users.length) return;
      const expiry = users.map((u) => ghExpiryCheck(core, hub.of(u), ctx.storage).catch((e) => console.error("GitHub 授权到期检查失败:", u, e)));
      const f = fresh(ctx.storage);
      const snap = linkedSnap(ctx.storage);
      const todos = todoSvc(core).todos;
      const linked = await snap.get(todos);
      const due = await dueTodoIssues(core, f, Date.now(), linked);
      // 同步写了的话 rev 变了: 趁 pdata 快照还热 (写时就地改过) 把新 rev 落下, 下一轮冷唤醒不用整组读
      const todo = due.keys.size ? syncTodoIssues(core, due.keys, undefined, linked).then(() => Promise.all([f.synced(due.repos), snap.get(todos)])) : Promise.resolve();
      await Promise.all([todo.catch((e) => console.error(SYNC_FAIL, e)), ...expiry]);
    },
  },
  hooks: {
    github: {
      on: async (_svc, body, headers, ctx) => {
        await fresh(ctx.storage)
          .hook(String((body as { repository?: { full_name?: unknown } })?.repository?.full_name ?? ""))
          .catch((e: unknown) => console.error("记 webhook 时间失败:", e));
        return onGithubHook(ctx.core(), headers.get(GITHUB_EVENT_HEADER) ?? "", body);
      },
    },
  },
  // 只交出 issue 代办要用的几样, 不交整个服务实例 (令牌存储, 授权流程留在插件内)
  // 用服务的账号拿到的是它自己的授权
  provides: {
    [GH_SERVICE]: (hub, uid): GhIssues => {
      const svc = hub.of(uid);
      return { auth: () => svc.auth(), token: () => svc.token(), call: (path, init) => svc.call(path, init), withToken: <T>(fn: (token: string) => Promise<T>) => svc.withToken(fn) };
    },
  },
  // PR 评论 (#769): 独立评审节点以评审令牌颁发人的授权发; 读 PR 与文件 (#2273): 代码评审动作以仓库配置人的授权读
  aspects: { ...GH_ASPECTS, ...GH_PR_READ_ASPECTS, ...GH_PR_REVIEW_ASPECTS, ...GH_PROVISION_ASPECTS },
  // 授权界面 (#1237): 服务端拼 plugin-view, 挂插槽 plugin.detail; 两端不手写 gh 界面
  views: {
    [GH_VIEW]: {
      render: (hub, uid, ctx) => renderGh(hub, uid, ctx),
      act: (hub, uid, call, args, ctx) => actGh(hub, uid, call, args, ctx),
      calls: Object.values(GH_CALL),
    },
  },
  purge: (hub, uid) => hub.purge(uid),
});
