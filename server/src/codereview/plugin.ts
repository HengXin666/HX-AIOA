import { ApiFail, CODEREVIEW_PLUGIN, CR_STORE_MISSING } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.codereview/plugin.json";
import { defineServerPlugin } from "../plugins/sdk/types";
import { D1ReviewStore } from "./d1-store";
import type { ReviewStore } from "./store";

export const CR_STORE_MISSING_TEXT = "评审存储不可用: 部署没绑 REVIEW_DB, 代码评审不开新轮";

/** 评审插件的服务: 只认自己的 REVIEW_DB, 没绑就没有存储, 不退回别的库。 */
export class CodeReviewService {
  readonly store: D1ReviewStore | null;

  constructor(db: D1Database | undefined) {
    this.store = db ? new D1ReviewStore(db) : null;
  }

  /** 开新轮前取存储; 没绑 REVIEW_DB 时抛 503, 调用方据此停开新轮。 */
  storeForRound(): ReviewStore {
    if (!this.store) throw new ApiFail(503, CR_STORE_MISSING, CR_STORE_MISSING_TEXT);
    return this.store;
  }
}

export const codeReviewPlugin = defineServerPlugin({
  id: CODEREVIEW_PLUGIN,
  manifest,
  create: (ctx) => new CodeReviewService(ctx.env.REVIEW_DB),
  // D1 建表在 Hub init 里发起一次; 没绑库或建表失败只记日志, 存储方法会再试
  schema: (_ctx, svc) => void svc().store?.ready().catch((e: unknown) => console.error(`${CR_STORE_MISSING_TEXT}; 建表失败:`, e)),
});
