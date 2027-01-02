// 取数与写操作: 只经 SDK 的 call; 写操作先改本地 (乐观), 失败回退并由宿主弹错误提示。
import { BGM_COLLECTION_LABEL, PATH_BGM_COLLECT, PATH_BGM_COLLECTIONS, PATH_BGM_EPISODES, PATH_BGM_PROGRESS, PATH_BGM_SUBJECT, PATH_BGM_TODAY } from "@hx-aioa/protocol";
import type { BgmCollection, BgmCollectionType, BgmMine, BgmPage, BgmProgress, BgmReply, BgmSubjectFull } from "@hx-aioa/protocol";
import type { FrameApi } from "@hx-aioa/frame-sdk";
import { store, type ListKey, type Shelf } from "./store";

export const PAGE = 30;
const CHANGED_DEBOUNCE_MS = 250;

let frame: FrameApi;
export function bindFrame(f: FrameApi) {
  frame = f;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 取一条列表; again 为真是重取 (按已加载的条数一次取回, 合并不重挂)。 */
export async function loadList(key: ListKey, again = false) {
  const s = store.list(key);
  if (!again) store.setList(key, { status: "loading" });
  try {
    if (key === "today") {
      const r = await frame.call<BgmReply<BgmCollection[]>>("GET", PATH_BGM_TODAY);
      store.merge(key, r.data, r.data.length, true);
      return;
    }
    const limit = String(Math.max(PAGE, s.ids.length));
    const r = await frame.call<BgmReply<BgmPage<BgmCollection>>>("GET", PATH_BGM_COLLECTIONS, { query: { type: String(key), limit, offset: "0" } });
    store.merge(key, r.data.items, r.data.total, true);
  } catch (e) {
    if (again) return;
    store.setList(key, { status: "error", error: errText(e) });
  }
}

export async function loadMore(key: Shelf) {
  const s = store.list(key);
  if (s.loadingMore || s.ids.length >= s.total) return;
  store.setList(key, { loadingMore: true });
  try {
    const r = await frame.call<BgmReply<BgmPage<BgmCollection>>>("GET", PATH_BGM_COLLECTIONS, {
      query: { type: String(key), limit: String(PAGE), offset: String(s.ids.length) },
    });
    store.merge(key, r.data.items, r.data.total, false);
  } catch (e) {
    store.setList(key, { loadingMore: false });
    frame.toast("error", `没取到更多: ${errText(e)}`);
  }
}

/** 宿主转来 changed (本插件数据变了): 只重取已经打开过的列表, 合并后只有变了的卡重画。 */
export function watchChanged(extra: () => void) {
  let timer = 0;
  return frame.onChanged(() => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      for (const key of ["today", 3, 1, 2] as const) if (store.list(key).status === "ready") void loadList(key, true);
      extra();
    }, CHANGED_DEBOUNCE_MS);
  });
}

async function optimistic<T>(id: number, apply: () => () => void, send: () => Promise<T>, fail: string): Promise<T | null> {
  store.begin(id);
  const undo = apply();
  try {
    return await send();
  } catch (e) {
    undo();
    frame.toast("error", `${fail}: ${errText(e)}`);
    return null;
  } finally {
    store.end(id);
  }
}

function setEp(id: number, ep: number) {
  const before = store.item(id);
  store.patch(id, (c) => ({ ...c, ep }));
  return () => {
    if (before) store.put(before, true);
    store.emit();
  };
}

/** 看完下一集: 本地先 +1, 再写 POST /progress。 */
export async function advance(id: number) {
  const c = store.item(id);
  if (!c) return;
  const next = c.ep + 1;
  const r = await optimistic(id, () => setEp(id, next), () => frame.call<BgmProgress>("POST", PATH_BGM_PROGRESS, { body: { subject: id, ep: next } }), "进度没记上");
  if (!r) return;
  if (r.ep !== next) store.patch(id, (x) => ({ ...x, ep: r.ep }));
  if (!r.synced) frame.toast("info", "bgm.tv 这次没写上, 已记在本地, 稍后自动补写");
  else if (c.subject.eps && next >= c.subject.eps) frame.toast("ok", `${c.subject.nameCn || c.subject.name} 全 ${c.subject.eps} 话看完了`);
}

/** 选集格: 看到第 upto 集 (0 清空)。 */
export async function watchUpto(id: number, upto: number, onLocal: (ep: number) => void) {
  const had = store.item(id)?.ep;
  const r = await optimistic(
    id,
    () => {
      onLocal(upto);
      const undoStore = store.item(id) ? setEp(id, upto) : () => {};
      return () => {
        undoStore();
        if (had !== undefined) onLocal(had);
      };
    },
    () => frame.call<BgmProgress>("POST", PATH_BGM_EPISODES, { body: { subject: id, upto } }),
    "进度没记上",
  );
  return r;
}

/** 改收藏状态 (想看 / 在看 / 看过), 乐观地挪到对应的栏。 */
export async function collect(full: BgmSubjectFull, type: BgmCollectionType, onLocal: (mine: BgmMine) => void) {
  const id = full.subject.id;
  const had = store.item(id);
  const prevMine = full.mine;
  const from = (had?.type ?? null) as ListKey | null;
  const to = ([3, 1, 2] as number[]).includes(type) ? (type as ListKey) : null;
  const r = await optimistic(
    id,
    () => {
      const base: BgmCollection = had ?? { subject: full.subject, type, ep: prevMine?.ep ?? 0, rate: prevMine?.rate ?? 0, updatedAt: new Date().toISOString() };
      store.put({ ...base, type }, true);
      const undoMove = store.move(id, from, to);
      onLocal({ ...(prevMine ?? { ep: 0, rate: 0, comment: "", tags: [] }), type });
      return () => {
        undoMove();
        if (had) store.put(had, true);
        store.emit();
        onLocal(prevMine);
      };
    },
    () => frame.call<BgmReply<BgmMine>>("POST", PATH_BGM_COLLECT, { body: { subject: id, type } }),
    "状态没改上",
  );
  if (r) frame.toast("ok", `已移到 ${BGM_COLLECTION_LABEL[type]}`);
}

export async function loadSubject(id: number) {
  const r = await frame.call<BgmReply<BgmSubjectFull>>("GET", PATH_BGM_SUBJECT.replace("{id}", String(id)));
  return r.data;
}
