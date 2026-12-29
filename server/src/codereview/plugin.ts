import { ApiFail, CODEREVIEW_PLUGIN, CR_STORE_MISSING, type CrRepo, type CrRound, type VcsPrFile, type VcsPrMeta, type VcsPrThread } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { prRead, prThreads } from "../vcs/pr-read";
import manifest from "../../../plugins/hengxin666.codereview/plugin.json";
import { defineServerPlugin } from "../plugins/sdk/types";
import { CR_ACTIONS } from "./actions";
import { CODE_PR_UNREADABLE, CR_DUE_TIMER, CR_PR_CACHE_MAX, CR_REPO_TTL_MS, CR_VIEW, CR_VIEW_CALL, crUnreadable } from "./constants";
import { D1ReviewStore } from "./d1-store";
import { sweep, tick } from "./dispatch";
import { SCHEDULE_ASPECTS } from "./schedule";
import { THREAD_ASPECTS } from "./threads";
import { actCodeReview, renderCodeReview } from "./view";
import { WS_CHECK_ASPECTS } from "./ws-check";
import { poolOptions, type CrPoolOut } from "./points";
import { poolOptionsCore } from "./pool";
import type { ReviewStore } from "./store";

// 本轮的 PR: 标题正文与按 base...head 的文件补丁
export type CrPr = { meta: VcsPrMeta; files: VcsPrFile[]; truncated: boolean };

const UNREAD = 502;
export const CR_STORE_MISSING_TEXT = "评审存储不可用: 部署没绑 REVIEW_DB, 代码评审不开新轮";

/** 评审插件的服务: 只认自己的 REVIEW_DB, 没绑就没有存储, 不退回别的库。 */
export class CodeReviewService {
  readonly store: D1ReviewStore | null;
  // 本轮 PR 的内存缓存 (键含 base 与 head), 只留最近几轮; 读失败的不留
  readonly prs = new Map<string, Promise<CrPr>>();
  // 本轮的讨论串 (键含轮号), 只留最近几轮; 读失败当没有
  readonly threads = new Map<string, Promise<VcsPrThread[]>>();
  // 账号的仓库配置 (只留启用的), 内存里放一会儿: 无关仓库的 PR 事件不读库
  private readonly repoCache = new Map<string, { at: number; list: Map<string, CrRepo> }>();
  // 选人范围的候选 (网关分组), 界面每次画都要: 内存里放一会儿, 不每次问网关; 读失败的不留
  private readonly poolCache = new Map<string, { at: number; out: Promise<CrPoolOut> }>();

  constructor(db: D1Database | undefined) {
    this.store = db ? new D1ReviewStore(db) : null;
  }

  /** 一轮看的 PR (按轮的 base...head 读, 内存里按轮缓存, 丢了重拉); 读不到时报授权缺什么。 */
  prFor(core: Core, r: Pick<CrRound, "uid" | "repo" | "number" | "base" | "head">): Promise<CrPr> {
    const key = `${r.uid}|${r.repo}|${r.number}|${r.base}|${r.head}`;
    const hit = this.prs.get(key);
    if (hit) return hit;
    const p = prRead(core, { uid: r.uid, repo: r.repo, number: r.number, head: r.head, ...(r.base ? { base: r.base } : {}) }).then((x) => {
      if (!x.meta) throw new ApiFail(UNREAD, CODE_PR_UNREADABLE, crUnreadable(r.repo));
      return { meta: x.meta, files: x.files, truncated: x.truncated };
    });
    this.remember(key, p);
    return p;
  }

  /** 一轮看的讨论串 (按轮缓存); 托管方读不到时当没有讨论。 */
  threadsFor(core: Core, r: Pick<CrRound, "uid" | "repo" | "number" | "n" | "head">): Promise<VcsPrThread[]> {
    const key = `${r.uid}|${r.repo}|${r.number}|${r.n}|${r.head}`;
    const hit = this.threads.get(key);
    if (hit) return hit;
    const p = prThreads(core, { uid: r.uid, repo: r.repo, number: r.number }).then((x) => x.threads);
    this.threads.set(key, p);
    for (const k of this.threads.keys()) if (this.threads.size > CR_PR_CACHE_MAX) this.threads.delete(k);
    p.catch(() => this.threads.get(key) === p && this.threads.delete(key));
    return p.catch(() => []);
  }

  /** 开新轮前取存储; 没绑 REVIEW_DB 时抛 503, 调用方据此停开新轮。 */
  storeForRound(): ReviewStore {
    if (!this.store) throw new ApiFail(503, CR_STORE_MISSING, CR_STORE_MISSING_TEXT);
    return this.store;
  }

  /** 账号对某仓库的启用配置; 过了有效期才整份重读一次。 */
  async repoOf(uid: string, repo: string, now = Date.now()): Promise<CrRepo | null> {
    if (!this.store) return null;
    let hit = this.repoCache.get(uid);
    if (!hit || now - hit.at > CR_REPO_TTL_MS) {
      hit = { at: now, list: new Map((await this.store.repos(uid)).filter((r) => r.enabled).map((r) => [r.repo, r])) };
      this.repoCache.set(uid, hit);
    }
    return hit.list.get(repo) ?? null;
  }

  /** 仓库配置下拉里的网关分组 (切点 codereview.pool.options), 过了有效期才再问网关。 */
  poolsOf(core: Core, uid: string, now = Date.now()): Promise<CrPoolOut> {
    const hit = this.poolCache.get(uid);
    if (hit && now - hit.at <= CR_REPO_TTL_MS) return hit.out;
    const out = poolOptions(core, uid, (u) => poolOptionsCore(core, u));
    this.poolCache.set(uid, { at: now, out });
    out.catch(() => this.poolCache.get(uid)?.out === out && this.poolCache.delete(uid));
    return out.catch((e: unknown) => ({ options: [], errors: [e instanceof Error ? e.message : String(e)] }));
  }

  /** 配置改了 (界面保存) 时作废这个账号的缓存。 */
  forgetRepos(uid: string): void {
    this.repoCache.delete(uid);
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
  // 界面: 仓库配置 (cr_repo 唯一写入口), PR 列表与台账详情, 停止评审 / 再审一轮; 没绑 REVIEW_DB 只显示提示
  views: { [CR_VIEW]: { render: (svc, uid, ctx) => renderCodeReview(svc, uid, ctx), act: (svc, uid, call, args, ctx, _at, client) => actCodeReview(svc, uid, call, args, ctx, client), calls: Object.values(CR_VIEW_CALL) } },
  // D1 建表在 Hub init 里发起一次; 没绑库或建表失败只记日志, 存储方法会再试
  // vcs.pr.event 上排程; 工作区自检没过的轮降级只看 diff
  // vcs.pr.thread 上认自己的线程: 作者回复排答复轮, GitHub 上被标已解决只记 gh-resolved
  aspects: { ...SCHEDULE_ASPECTS, ...WS_CHECK_ASPECTS, ...THREAD_ASPECTS },
  // 防抖到点开轮: 软闹钟只记内存, 回收后闹钟到点探一次, 由库里的 due 推导
  timer: { names: [CR_DUE_TIMER], soft: [CR_DUE_TIMER], fire: async (svc, _name, ctx) => void (await tick(svc, ctx)) },
  // 每 30 分钟: 派出太久没交的轮记超时并换人, 顺带兜住丢了的闹钟
  cron: { halfHourly: (svc, ctx) => sweep(svc, ctx) },
  schema: (_ctx, svc) => void svc().store?.ready().catch((e: unknown) => console.error(`${CR_STORE_MISSING_TEXT}; 建表失败:`, e)),
});
