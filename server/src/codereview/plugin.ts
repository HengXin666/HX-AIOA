import { ApiFail, CODEREVIEW_PLUGIN, CR_STORE_MISSING, type VcsPrFile, type VcsPrMeta } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.codereview/plugin.json";
import { defineServerPlugin } from "../plugins/sdk/types";
import { CR_ACTIONS } from "./actions";
import { CR_PR_CACHE_MAX } from "./constants";
import { D1ReviewStore } from "./d1-store";
import type { ReviewStore } from "./store";

// 本轮的 PR: 标题正文与按 base...head 的文件补丁
export type CrPr = { meta: VcsPrMeta; files: VcsPrFile[]; truncated: boolean };

export const CR_STORE_MISSING_TEXT = "评审存储不可用: 部署没绑 REVIEW_DB, 代码评审不开新轮";

/** 评审插件的服务: 只认自己的 REVIEW_DB, 没绑就没有存储, 不退回别的库。 */
export class CodeReviewService {
  readonly store: D1ReviewStore | null;
  // 本轮 PR 的内存缓存 (键含 base 与 head), 只留最近几轮; 读失败的不留
  readonly prs = new Map<string, Promise<CrPr>>();

  constructor(db: D1Database | undefined) {
    this.store = db ? new D1ReviewStore(db) : null;
  }

  /** 开新轮前取存储; 没绑 REVIEW_DB 时抛 503, 调用方据此停开新轮。 */
  storeForRound(): ReviewStore {
    if (!this.store) throw new ApiFail(503, CR_STORE_MISSING, CR_STORE_MISSING_TEXT);
    return this.store;
  }

  remember(key: string, p: Promise<CrPr>): void {
    this.prs.set(key, p);
    for (const k of this.prs.keys()) if (this.prs.size > CR_PR_CACHE_MAX) this.prs.delete(k);
    p.catch(() => this.prs.get(key) === p && this.prs.delete(key));
  }
}

export const codeReviewPlugin = defineServerPlugin({
  id: CODEREVIEW_PLUGIN,
  manifest,
  create: (ctx) => new CodeReviewService(ctx.env.REVIEW_DB),
  // 评审 Agent 只经通用动作口 (hxaioa plugin run codereview <动作>) 拿输入与交结果, 写动作 submit 只有本轮令牌放行
  actions: CR_ACTIONS,
  // D1 建表在 Hub init 里发起一次; 没绑库或建表失败只记日志, 存储方法会再试
  schema: (_ctx, svc) => void svc().store?.ready().catch((e: unknown) => console.error(`${CR_STORE_MISSING_TEXT}; 建表失败:`, e)),
});
