import { mkdirSync, writeFileSync } from "node:fs";
import type { CrRepo, CrRound, CrRun, PluginView } from "@hx-aioa/protocol";
import { CODEREVIEW_PLUGIN, checkPluginView } from "@hx-aioa/protocol";
import manifest from "../plugins/hengxin666.codereview/plugin.json";

// 局部更新演示 (#2623): 用服务端单测同款假数据真跑 bgm 主页与代码评审界面, 存成 Web 的 ?mock=pvlive 要画的样例; 重跑: node --import tsx tools/pview-live-fixtures.ts
// 根包是 cjs, 不支持顶层 await; 服务端模块与测试夹具在 main 里按需载入
const load = async () => ({
  ...(await import("../server/test/sql")),
  ...(await import("../server/test/d1-fake")),
  ...(await import("../server/test/sdk-fixture")),
  ...(await import("../server/src/bgm/client")),
  ...(await import("../server/src/bgm/service")),
  ...(await import("../server/src/bgm/store")),
  ...(await import("../server/src/bgm/view")),
  ...(await import("../server/src/codereview/plugin")),
  ...(await import("../server/src/codereview/view")),
  C: await import("../server/src/codereview/constants"),
});
type Mods = Awaited<ReturnType<typeof load>>;

const OUT = new URL("../protocol/fixtures/plugin-view/", import.meta.url);
const PAT = "pat-secret-123";
// 2026-12-21 是周一 (东八区), 日历里周一更新的算今日更新
const NOW = Date.UTC(2026, 11, 21, 4);
const MONDAY = 1;
const EPS = 12;
const COVER_HOST = "https://lain.bgm.tv/pic/";
const ANIME: { id: number; cn: string; ep: number; today?: boolean }[] = [
  { id: 1, cn: "葬送的芙莉莲", ep: 4, today: true },
  { id: 2, cn: "药屋少女的呢喃", ep: 7, today: true },
  { id: 3, cn: "迷宫饭", ep: 2, today: true },
  { id: 4, cn: "孤独摇滚", ep: 9 },
  { id: 5, cn: "间谍过家家", ep: 5 },
  { id: 6, cn: "我推的孩子", ep: 1 },
  { id: 7, cn: "排球少年", ep: 10 },
  { id: 8, cn: "电锯人", ep: 3 },
];
const HUES = [12, 48, 96, 150, 200, 240, 280, 320];

const subject = (a: (typeof ANIME)[number]) => ({ id: a.id, name: `n${a.id}`, name_cn: a.cn, eps: EPS, date: "2026-10-03", rating: { score: 8.1 }, images: { common: `${COVER_HOST}${a.id}.jpg` } });

/** 封面: 离线截图取不到 bgm.tv, 换成统一 2:3 的内嵌 SVG 色块。 */
function coverSvg(i: number, title: string): string {
  const h = HUES[i % HUES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300" viewBox="0 0 200 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},60%,55%)"/><stop offset="1" stop-color="hsl(${h + 40},55%,28%)"/></linearGradient></defs><rect width="200" height="300" fill="url(#g)"/><text x="100" y="160" font-size="22" text-anchor="middle" fill="#fff" font-family="sans-serif">${title}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** 假 bgm (同 server/test/bgm-view.test.ts 的路由): 日历, 令牌验证, 在看收藏。 */
function fakeBgmFetch(): typeof globalThis.fetch {
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/calendar") return ok([{ weekday: { id: MONDAY }, items: ANIME.filter((a) => a.today).map(subject) }]);
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections") {
      const watching = Number(url.searchParams.get("type")) === 3;
      const data = watching ? ANIME.map((a) => ({ subject: subject(a), type: 3, ep_status: a.ep, rate: 0, updated_at: "2026-12-01" })) : [];
      return ok({ total: data.length, data });
    }
    return new Response("{}", { status: 404 });
  }) as typeof globalThis.fetch;
}

function check(v: PluginView, what: string): void {
  const errs = checkPluginView(v);
  if (errs.length) throw new Error(`${what} 界面不合协议: ${errs.join("; ")}`);
}

async function bgmHome({ BgmStore, BgmService, BgmClient, memSql, renderPage, OWNER }: Mods): Promise<PluginView> {
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(fakeBgmFetch()), { secret: "server-secret", app: null, now: () => NOW });
  await svc.putPat(OWNER, PAT);
  const v = await renderPage(svc, OWNER, NOW);
  check(v, "bgm 主页");
  let s = JSON.stringify(v);
  for (const [i, a] of ANIME.entries()) s = s.split(`${COVER_HOST}${a.id}.jpg`).join(coverSvg(i, a.cn));
  return JSON.parse(s) as PluginView;
}

const REPO = "HengXin666/HX-AIOA";
const T0 = NOW - 3_600_000;
const MIN = 60_000;

async function codeReview({ fakeD1, CodeReviewService, codeReviewPlugin, hub, row, OWNER, renderCodeReview, actCodeReview, C }: Mods): Promise<{ view: PluginView; detail: PluginView }> {
  const d1 = fakeD1();
  const svc = new CodeReviewService(d1.d1);
  const stub = { id: "t.stub", create: () => null, aspects: { "codereview.pool.options": async () => ({ options: [{ value: "g_rev", label: "HX-OA / 评审组" }] }) } };
  const t = hub({ [CODEREVIEW_PLUGIN]: { ...codeReviewPlugin, create: () => svc }, [stub.id]: stub }, [row(CODEREVIEW_PLUGIN, { name: manifest.name, contributes: manifest.contributes }), row(stub.id)], { [OWNER]: [CODEREVIEW_PLUGIN, stub.id] });
  t.core.ctx = { store: { grant: (id: string) => (id ? { id, uid: OWNER } : null) } };
  const ctx = (t.host as unknown as { ctx: (id: string) => never }).ctx(CODEREVIEW_PLUGIN);
  const st = svc.store!;
  const repo: CrRepo = { uid: OWNER, repo: REPO, enabled: true, context: "workspace", rounds: 4, pool: "g_rev", notes: "重点看并发与额度", ignore: [], updated: T0 };
  await st.saveRepo(repo);
  const key = (number: number) => ({ uid: OWNER, repo: REPO, number });
  const run = (number: number, over: Partial<CrRun>): CrRun => ({ ...key(number), state: "idle", head: "9f3c2a1b77", base: "b0", reviewed: "", round: 1, replies: 0, misses: 0, due: 0, verdict: "", summary: "", updated: T0, ...over });
  await st.putRun(run(2617, { state: "running", round: 2, head: "c0ffee4242", updated: T0 + 30 * MIN, summary: "第 1 轮需改: 2 处必改" }), null);
  await st.putRun(run(2598, { state: "final", round: 3, verdict: "pass", head: "a1b2c3d4e5", updated: T0 + 10 * MIN, summary: "三轮后通过" }), null);
  await st.putRun(run(2571, { state: "stopped", round: 1, misses: 1, head: "5e6f7a8b9c", updated: T0 }), null);
  const round = (n: string, over: Partial<CrRound>): CrRound => ({ ...key(2617), n, kind: "follow", head: "c0ffee4242", prev: "9f3c2a1b77", base: "b0", mode: "workspace", state: "dispatched", grant: "ctx_g1", gateway: "gw", account: "acc", project: "p", tries: 0, review: "", meta: { agent: "评审-1" }, at: T0 + 20 * MIN, done: 0, ...over });
  await st.claimRound(round("1", { kind: "full", head: "9f3c2a1b77", prev: "", state: "published", at: T0, done: T0 + 15 * MIN }));
  await st.claimRound(round("2", {}));
  const finding = (fp: string, over: Record<string, unknown>) => ({ ...key(2617), fp, track: fp.slice(0, 4), path: "client/web/src/core/pview.ts", line: 42, side: "RIGHT" as const, window: "reload()", severity: "must" as const, title: "整页重取会丢掉展开状态", body: { why: "每次定时刷新都换掉整棵树", suggestion: "按 key 合并只换变了的节点", evidence: "setInterval -> reload" }, status: "open" as const, first: 1, last: 2, thread: "", root: 0, url: "", seen: 0, ours: 0, hint: "" as const, reason: "", reopened: 0, ...over });
  await st.applyLedger(key(2617), [
    { kind: "add", finding: finding("aaaa11112222", {}) },
    { kind: "add", finding: finding("bbbb11112222", { severity: "nit", status: "resolved", line: 88, title: "注释用了全角逗号", url: "https://github.com/HengXin666/HX-AIOA/pull/2617#discussion_r1" }) },
    { kind: "add", finding: finding("cccc11112222", { severity: "should", path: "client/web/src/ui/pview/nodes.tsx", line: 120, title: "列表行缺 key, 合并时认不出同一行" }) },
  ]);
  const view = await renderCodeReview(svc, OWNER, ctx);
  check(view, "代码评审首页");
  const got = await actCodeReview(svc, OWNER, C.CR_VIEW_CALL.open, { repo: REPO, number: 2617 }, ctx, { net: false, patch: false });
  if (!got.view) throw new Error("PR 详情没回界面");
  check(got.view, "代码评审 PR 详情");
  return { view, detail: got.view };
}

async function main(): Promise<void> {
  const m = await load();
  mkdirSync(OUT, { recursive: true });
  const save = (name: string, body: unknown) => writeFileSync(new URL(name, OUT), `${JSON.stringify(body, null, 1)}\n`);
  save("bgm-live.json", { now: NOW, view: await bgmHome(m) });
  save("codereview.json", { now: NOW, ...(await codeReview(m)) });
  console.log("已写 protocol/fixtures/plugin-view/bgm-live.json 与 codereview.json");
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
