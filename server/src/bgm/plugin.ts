import { type PluginView, type ViewReply, BGM_COLLECTION_TYPES, BGM_PLUGIN, BGM_VIEW, PATH_BGM_CALENDAR, PATH_BGM_COLLECTIONS, PATH_BGM_OAUTH_CALLBACK, PATH_BGM_OAUTH_START, PATH_BGM_PROGRESS, PATH_BGM_SEARCH, PATH_BGM_STATUS, PATH_BGM_TOKEN } from "@hx-aioa/protocol";
import manifest from "../../../plugins/hengxin666.bgm/plugin.json";
import { CODE_BAD_REQUEST, DELETE, GET, POST, PUT } from "../constants";
import { ROOM, route, type ReqCtx } from "../core";
import type { Env } from "../env";
import { ApiFail, json, readJson } from "../http";
import { dataAcctOf } from "../plugins/who";
import { defineServerPlugin, type PluginRoute } from "../plugins/sdk/types";
import { BgmClient, type OAuthApp } from "./client";
import { BgmEpisodes } from "./episodes";
import { actToday, BgmRemind, REMIND_CALL, REMIND_VIEW, renderToday } from "./remind";
import { changed } from "./live";
import { BGM_ACCENT, PAGE_CALL, PAGE_MAX, QUERY_MAX, WB_TIMER } from "./constants";
import { WriteBack } from "./writeback";
import { retryDue } from "./outbox";
import { BgmService } from "./service";
import { BgmStore } from "./store";
import { BGM_SHARE_SHELF, BGM_SHARE_TITLE } from "./constants";
import { actPage, drawPage, fetchedPage } from "./view";
import { BROWSE_CALL } from "./browse";
import { DETAIL_CALL } from "./detail";
import { EP_CALL } from "./episodes";
import { WALL_CALL, HOME_CALL } from "./home";
import { PERSON_CALL } from "./person";
import { REVIEW_CALL } from "./review";
import { SHELF_CALL } from "./shelf";

// 显式标类型: 经登记表推断会成环
const svcOf = (c: ReqCtx): BgmService => (c.core.l2a as { get: (id: string) => unknown }).get(BGM_PLUGIN) as BgmService;
const acct = (c: ReqCtx) => dataAcctOf(c.core, c.who);
const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);

// 番剧记录整页按博客粉 (#2204): 主页, 详情, 今日更新 (#2271) 与回包里的新界面都带上插件主色
const tint = (v: PluginView): PluginView => ({ ...v, accent: BGM_ACCENT });
const tinted = <R extends ViewReply | void>(r: R): R => (r && r.view ? { ...r, view: tint(r.view) } : r);
// actPage 接的全部动作 (#2272); 集数动作按前缀一族
const PAGE_CALLS = [`${EP_CALL}*`, ...Object.values(BROWSE_CALL), WALL_CALL, DETAIL_CALL.home, DETAIL_CALL.detail, DETAIL_CALL.collect, DETAIL_CALL.uncollect, PERSON_CALL, SHELF_CALL, ...Object.values(REVIEW_CALL), ...Object.values(HOME_CALL), ...Object.values(PAGE_CALL)];

async function field(c: ReqCtx, name: string): Promise<string> {
  const b = (await readJson(c.req)) as Record<string, unknown> | null;
  const v = b && typeof b === "object" ? b[name] : undefined;
  if (typeof v !== "string" || !v.trim()) throw bad(`缺少 ${name}`);
  return v.trim();
}

function paging(q: URLSearchParams): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Number(q.get("limit")) || PAGE_MAX, 1), PAGE_MAX);
  return { limit, offset: Math.max(Number(q.get("offset")) || 0, 0) };
}

/** 三项齐了才开跳转授权 (回调页地址也是服务端配置, 不收客户端传的, 防止把 code 引到别处)。 */
export function oauthApp(env: Env): OAuthApp | null {
  const { BGM_CLIENT_ID: id, BGM_CLIENT_SECRET: secret, BGM_REDIRECT_URI: redirect } = env;
  return id && secret && redirect ? { id, secret, redirect } : null;
}

/**
 * bgm.tv 番剧记录 (#910): 授权与只读接口; 界面未连接是令牌三步引导 (#1069), 已连接是追番主页;
 * 进度写入 (#927) 先记本地待写再写回 bgm, 失败可重试。
 * 令牌只在服务端 (加密落库), 任何接口都不回显; 打开页面不等出网 (#1097): 公开数据交给会直连的客户端用用户自己的网络取, 其余服务端回包后再取。
 */
export const bgmPlugin = defineServerPlugin({
  id: BGM_PLUGIN,
  manifest,
  create: (ctx) => {
    const svc = new BgmService(new BgmStore(ctx.sql, { link: ctx.table("link"), state: ctx.table("state"), cache: ctx.table("cache"), pending: ctx.table("pending"), want: ctx.table("want"), review: ctx.table("review") }), new BgmClient(ctx.fetch), {
      secret: ctx.env.TOKEN_SECRET || ctx.env.AUTH_TOKEN,
      app: oauthApp(ctx.env),
      now: Date.now,
    });
    svc.eps = new BgmEpisodes(ctx.sql, ctx.table("eps"), svc, Date.now);
    svc.remind = new BgmRemind(ctx.sql, ctx.table("remind"));
    // 写回 bgm 不挡点击 (主人: "你不会在后台异步吗?"): 与 lazy.settle 一样在 DO 里回包后接着跑, 落定推 pdata_sync
    svc.later = (job) => void job;
    svc.settled = (u) => changed(ctx, u);
    // 没写上的按写回状态退避重试: 软闹钟到点当场重写, 实例回收丢了闹钟由 cron 每 30 分钟兜底 (待写与状态都在库里)
    svc.wb = new WriteBack(ctx.sql, ctx.table("wb"), Date.now);
    svc.arm = (at) => void ctx.timers.set(WB_TIMER, at, true).catch((e: unknown) => console.error("bgm 写回闹钟没排上:", e));
    svc.friends = (u) =>
      ctx.shared(u, BGM_SHARE_SHELF).map((s) => {
        const p = ctx.core().users.get(s.owner);
        return { owner: s.owner, name: p ? p.display || p.name : s.owner };
      });
    return svc;
  },
  schema: (_ctx, svc) => {
    const s = svc();
    s.store.init();
    s.eps?.init();
    s.remind?.init();
    s.wb?.init();
  },
  timer: { names: [WB_TIMER], soft: [WB_TIMER], fire: async (svc) => void (await retryDue(svc)) },
  cron: { halfHourly: (svc) => retryDue(svc) },
  routes: (): PluginRoute[] => [
    route(GET, PATH_BGM_STATUS, ROOM, (c) => json(svcOf(c).status(acct(c)))),
    route(POST, PATH_BGM_OAUTH_START, ROOM, (c) => json(svcOf(c).start(acct(c)))),
    route(POST, PATH_BGM_OAUTH_CALLBACK, ROOM, async (c) => {
      const b = (await readJson(c.req)) as Record<string, unknown> | null;
      const code = typeof b?.code === "string" ? b.code : "";
      const state = typeof b?.state === "string" ? b.state : "";
      if (!code || !state) throw bad("缺少 code 或 state");
      return json(await svcOf(c).callback(acct(c), code, state));
    }),
    route(PUT, PATH_BGM_TOKEN, ROOM, async (c) => json(await svcOf(c).putPat(acct(c), await field(c, "token")))),
    route(DELETE, PATH_BGM_TOKEN, ROOM, (c) => (svcOf(c).unlink(acct(c)), json(svcOf(c).status(acct(c))))),
    route(GET, PATH_BGM_CALENDAR, ROOM, async (c) => json(await svcOf(c).calendar())),
    route(GET, PATH_BGM_SEARCH, ROOM, async (c) => {
      const q = (c.url.searchParams.get("q") ?? "").trim();
      if (!q || q.length > QUERY_MAX) throw bad(`搜索词 1 到 ${QUERY_MAX} 个字`);
      const p = paging(c.url.searchParams);
      return json(await svcOf(c).search(q, p.limit, p.offset));
    }),
    route(POST, PATH_BGM_PROGRESS, ROOM, async (c) => {
      const b = (await readJson(c.req)) as Record<string, unknown> | null;
      const subject = b?.subject;
      const ep = b?.ep;
      if (!Number.isInteger(subject) || (subject as number) <= 0) throw bad("subject 要是条目 id");
      if (ep !== undefined && (!Number.isInteger(ep) || (ep as number) <= 0)) throw bad("ep 要是正整数 (看完第几集)");
      return json(await svcOf(c).progress(acct(c), subject as number, ep as number | undefined));
    }),
    route(GET, PATH_BGM_COLLECTIONS, ROOM, async (c) => {
      const t = Number(c.url.searchParams.get("type")) || undefined;
      if (t !== undefined && !(BGM_COLLECTION_TYPES as readonly number[]).includes(t)) throw bad("type 只能是 1 到 5");
      const p = paging(c.url.searchParams);
      return json(await svcOf(c).collections(acct(c), t, p.limit, p.offset));
    }),
  ],
  // 共享 (#1192): 片单一个资源, 只读; 连上 Bangumi 才列出
  shares: {
    list: (svc, owner) => (svc.store.link(owner) ? [{ rid: BGM_SHARE_SHELF, title: BGM_SHARE_TITLE }] : []),
    title: (_svc, _owner, type, rid) => (type === BGM_SHARE_SHELF && rid === BGM_SHARE_SHELF ? BGM_SHARE_TITLE : null),
  },
  views: {
    // 写成功后经 ctx.core() 推 pdata_sync, 界面实时重取 (#1069)
    [BGM_VIEW]: {
      render: async (svc, uid, ctx, _at, client) => tint(await drawPage(svc, uid, ctx, client ?? { net: false })),
      act: async (svc, uid, call, args, ctx, _at, client) => tinted(await actPage(svc, uid, call, args, ctx, client ?? { net: false })),
      calls: PAGE_CALLS,
      fetched: async (svc, uid, got, ctx, client) => tinted(await fetchedPage(svc, uid, got, ctx, client)),
    },
    [REMIND_VIEW]: { render: async (svc, uid) => tint(await renderToday(svc, uid)), act: async (svc, uid, call, args, ctx) => tinted(await actToday(svc, uid, call, args, ctx)), calls: Object.values(REMIND_CALL) },
  },
  purge: (svc, uid) => svc.store.purge(uid) + (svc.eps?.purge(uid) ?? 0) + (svc.remind?.purge(uid) ?? 0) + (svc.wb?.purge(uid) ?? 0),
});
