// 插件界面秒开与乐观 (#2351 u3) 自测: node --import tsx src/core/pview-cache.check.ts (不进应用包)
import type { PluginView, ViewAction, ViewNode } from "@hx-aioa/protocol";
import { TXT_STALE, optimisticStart, optimisticUndo, pviewKey, pviewMerge, pviewOpen, type PvCached, type PvFetched, type PvFrame, type PvShown, type PvStore } from "./pview-cache";

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`失败: ${what}`);
}

const mem = (): PvStore & { m: Map<string, PvCached> } => {
  const m = new Map<string, PvCached>();
  return { m, get: async (k) => m.get(k), put: async (k, v) => void m.set(k, v) };
};
const text = (key: string, t: string): ViewNode => ({ t: "text", key, text: t }) as ViewNode;
const page = (t: string): PluginView => ({ v: 1, title: "番剧", nodes: [text("ep", t)] }) as PluginView;
const ETAG = 'W/"a1"';

// 跑一次进页, 记下每一帧, 并按宿主的并法算出最后显示的
async function open(store: PvStore, key: string, pull: (etag: string | null) => Promise<PvFetched>): Promise<{ frames: PvFrame[]; shown: PvShown; etags: (string | null)[] }> {
  const frames: PvFrame[] = [];
  const etags: (string | null)[] = [];
  let shown: PvShown = { view: null, error: null, loading: true };
  await pviewOpen(store, key, (e) => (etags.push(e), pull(e)), (f) => {
    frames.push(f);
    shown = pviewMerge(shown, f);
  });
  return { frames, shown, etags };
}

ok(pviewKey("u1", "p", "home", "app.page", { b: "2", a: "1" }) === pviewKey("u1", "p", "home", "app.page", { a: "1", b: "2" }), "ctx 键序不影响缓存键");
ok(pviewKey("u1", "p", "home") !== pviewKey("u2", "p", "home"), "按账号分开");
ok(pviewKey("u1", "p", "home", "app.page", { path: "x" }) !== pviewKey("u1", "p", "home", "app.page", { path: "y" }), "按 ctx 分开");

const store = mem();
const key = pviewKey("u1", "bgm", "home", "app.page", {});
const v1 = page("看过 3 话");

const a = await open(store, key, async () => ({ status: 200, view: v1, etag: ETAG }));
ok(a.frames.length === 1 && a.frames[0]!.from === "net", "第一次进页没缓存, 第一帧来自网络 (此前画骨架)");
ok(a.etags[0] === null, "第一次不带 ETag");
ok(store.m.get(key)?.view === v1 && store.m.get(key)?.etag === ETAG, "取到的存进缓存");

const b = await open(store, key, async () => ({ status: 304, view: null, etag: ETAG }));
ok(b.frames[0]!.from === "cache" && b.frames[0]!.view === v1, "二次进页首帧来自缓存");
ok(b.etags[0] === ETAG, "二次进页带上次的 ETag 校对");
ok(b.shown.view === v1 && !b.shown.loading && !b.shown.error, "304 留着缓存那份");

const v2 = page("看过 4 话");
const c = await open(store, key, async () => ({ status: 200, view: v2, etag: 'W/"a2"' }));
ok(c.frames[0]!.view === v1 && c.shown.view === v2, "先画上次, 新的到了原地换上");
ok(store.m.get(key)?.view === v2, "新的写回缓存");

const d = await open(store, key, async () => {
  throw new Error("网络不通");
});
ok(d.frames[0]!.from === "cache" && d.shown.view === v2, "断网显示上次");
ok(d.shown.error?.startsWith(TXT_STALE), "断网时标出是上次的内容");

const e = await open(mem(), key, async () => {
  throw new Error("网络不通");
});
ok(e.shown.view === null && e.shown.error === "网络不通", "没缓存又断网: 报错 (宿主给重试)");

const newer = page("看过 5 话");
const kept = pviewMerge({ view: newer, error: null, loading: false }, { view: v2, from: "cache", error: null, loading: true });
ok(kept.view === newer && !kept.loading, "页开着时重取, 旧缓存不盖住手上更新的");
const offline = pviewMerge({ view: newer, error: null, loading: false }, { view: v2, from: "cache", error: `${TXT_STALE} (x)`, loading: false });
ok(offline.view === newer && offline.error, "页开着时重取失败, 留着手上的");

const watched: ViewAction = { call: "watch", label: "看完第 4 话", optimistic: [{ key: "ep", node: text("ep", "看过 4 话") }] } as ViewAction;
const o = optimisticStart(v1, watched);
ok(o && JSON.stringify(o.shown.nodes[0]) === JSON.stringify(text("ep", "看过 4 话")), "点下先套乐观补丁");
ok(o && optimisticUndo(o.shown, o) === v1, "乐观补丁失败退回原样");
ok(o && optimisticUndo(newer, o) === null, "期间界面被换过: 不退回旧的, 交给重取");
ok(optimisticStart(v1, { call: "watch", label: "x" }) === null, "没写 optimistic 的照旧等回包");
ok(optimisticStart(v1, { call: "watch", label: "x", optimistic: [{ key: "nope", node: null }] } as ViewAction) === null, "key 对不上不套");
ok(optimisticStart(null, watched) === null, "还没界面不套");

console.log("pview-cache 自测通过");
