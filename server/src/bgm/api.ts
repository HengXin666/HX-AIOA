import { BGM_COLLECTION_TYPES, BGM_PLUGIN, PATH_BGM_COLLECT, PATH_BGM_EPISODES, PATH_BGM_SUBJECT, PATH_BGM_TODAY, type BgmCollectionType, type BgmMine, type BgmProgress, type BgmReply, type BgmSubjectFull } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, GET, POST } from "../constants";
import { ROOM, route, type ReqCtx } from "../core";
import { ApiFail, json, pathParam, readJson } from "../http";
import { dataAcctOf } from "../plugins/who";
import type { PluginContext, PluginRoute } from "../plugins/sdk/types";
import { mineNow } from "./detail";
import { changed } from "./live";
import { joined } from "./model";
import { todayReply } from "./remind";
import type { BgmService } from "./service";

// 插件自带前端的数据接口 (#2624): 只是把界面动作已有的读写换成纯数据回包, 缓存, 待写, 写回队列与推送都走原路

// 显式标类型: 经登记表推断会成环
export const svcOf = (c: ReqCtx): BgmService => (c.core.l2a as { get: (id: string) => unknown }).get(BGM_PLUGIN) as BgmService;
export const acct = (c: ReqCtx) => dataAcctOf(c.core, c.who);
export const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);

const posInt = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v > 0;
const epsOf = (svc: BgmService) => {
  if (!svc.eps) throw new Error("bgm 单集状态没挂上");
  return svc.eps;
};

/** 详情一次给全: 条目 (1 天), 我的收藏 (5 分钟), 正片章节 (5 分钟) 三份缓存并行读, 本地待写叠上; 没连接不读章节。 */
export async function subjectFull(svc: BgmService, u: string, id: number): Promise<BgmReply<BgmSubjectFull>> {
  const linked = svc.status(u).linked;
  const [d, mine, eps] = await Promise.all([svc.detail(id), svc.mine(u, id), linked ? epsOf(svc).list(u, id) : null]);
  return { ...joined(eps ? [d, mine, eps] : [d, mine]), data: { subject: d.data, mine: mineNow(svc, u, id, mine.data), episodes: eps?.data ?? [] } };
}

/** 改收藏状态: 与详情下拉同一条写回 (先记本地待写); 回我的收藏 (待写叠上), bgm 没写上时 error 说原因。 */
export async function collectMine(svc: BgmService, u: string, subject: number, type: BgmCollectionType): Promise<BgmReply<BgmMine>> {
  const w = await svc.collect(u, subject, type);
  // 写已经记下, 读我的收藏失败不该让这次写看起来失败: 给本地叠加后的那份并标旧
  const mine = await svc.mine(u, subject).catch((e: unknown): BgmReply<BgmMine> => {
    if (!(e instanceof ApiFail) || e.status !== 502) throw e;
    return { data: null, at: svc.now(), stale: true, error: e.message };
  });
  const out: BgmReply<BgmMine> = { ...mine, data: mineNow(svc, u, subject, mine.data) };
  return w.synced ? out : { ...out, error: w.error ?? "bgm.tv 没写上, 先记在本地" };
}

/** 看到第 upto 集 (0 清空)。 */
export const episodesUpto = (svc: BgmService, u: string, subject: number, upto: number): Promise<BgmProgress> => epsOf(svc).upto(u, subject, upto);

async function body(c: ReqCtx): Promise<Record<string, unknown>> {
  const b = (await readJson(c.req)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object") throw bad("请求体要是 JSON 对象");
  if (!posInt(b.subject)) throw bad("subject 要是条目 id");
  return b;
}

/** 写类接口: 写完 (写上或先记本地都算数据变了) 推 pdata_sync, 与界面动作的 written 同一条。 */
const wrote = <T>(ctx: PluginContext, u: string, r: T): T => (changed(ctx, u), r);

export function bgmApiRoutes(ctx: PluginContext): PluginRoute[] {
  return [
    route(GET, PATH_BGM_SUBJECT, ROOM, async (c) => {
      const id = Number(pathParam(c.params, 0));
      if (!posInt(id)) throw bad("条目 id 要是正整数");
      return json(await subjectFull(svcOf(c), acct(c), id));
    }),
    route(POST, PATH_BGM_COLLECT, ROOM, async (c) => {
      const b = await body(c);
      if (!(BGM_COLLECTION_TYPES as readonly unknown[]).includes(b.type)) throw bad("type 只能是 1 到 5");
      const u = acct(c);
      return json(wrote(ctx, u, await collectMine(svcOf(c), u, b.subject as number, b.type as BgmCollectionType)));
    }),
    route(POST, PATH_BGM_EPISODES, ROOM, async (c) => {
      const b = await body(c);
      if (!(b.upto === 0 || posInt(b.upto))) throw bad("upto 要是看到第几集 (0 是清空)");
      const u = acct(c);
      return json(wrote(ctx, u, await episodesUpto(svcOf(c), u, b.subject as number, b.upto as number)));
    }),
    route(GET, PATH_BGM_TODAY, ROOM, async (c) => {
      const svc = svcOf(c);
      return json(await todayReply(svc, acct(c), svc.now()));
    }),
  ];
}
