import { applyFeedSignal, PATH_FEED_SIGNALS, QUERY_FEED_GROUP, type FeedSignalFacts, type FeedSignalPage, type FeedSignalPatch, type FeedSignalWriteResult } from "@hx-aioa/protocol";
import { api } from "./auth";
import { Emitter } from "./emitter";
import { factsOf, LEGACY_MARKS_KEY, legacyEmpty, legacyUpload, type LegacyMarks } from "./feed-signals-model";

// 切点 ui.feed.signal 的 core: 实现 (#678): 本人对信息流条目的标记存服务端, 打开群时取一次, 改了先显示再写, 写失败退回原值并抛给调用方 (toast + 重试)
// 入参: 群, 条目 key, 改动 (state / label / note / opened); 结果: 服务端写后的值。插件可改入参 (如噪音必填理由), 改结果或短路 (只记本机)
export type FeedChange = Omit<FeedSignalPatch, "group" | "item">;
const EMPTY: FeedSignalFacts = {};

const post = (patches: FeedSignalPatch[]) => api<FeedSignalWriteResult>(PATH_FEED_SIGNALS, { method: "POST", body: JSON.stringify({ patches }) });

function readLegacy(): LegacyMarks | null {
  const raw = localStorage.getItem(LEGACY_MARKS_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LegacyMarks;
  } catch {
    localStorage.removeItem(LEGACY_MARKS_KEY);
    return null;
  }
}

class FeedSignals {
  readonly changed = new Emitter<void>();
  version = 0;
  private groups = new Map<string, Map<string, FeedSignalFacts>>();
  private loading = new Map<string, Promise<void>>();

  get = (group: string, key: string): FeedSignalFacts => this.groups.get(group)?.get(key) ?? EMPTY;
  loaded = (group: string): boolean => this.groups.has(group);

  private put(group: string, key: string, f: FeedSignalFacts): void {
    let m = this.groups.get(group);
    if (!m) this.groups.set(group, (m = new Map()));
    m.set(key, f);
    this.version++;
    this.changed.emit();
  }

  /** 打开群时取本人在这个群的全部标记; 同一个群只取一次, 失败可再调。 */
  load(group: string): Promise<void> {
    const had = this.loading.get(group);
    if (had) return had;
    const p = api<FeedSignalPage>(`${PATH_FEED_SIGNALS}?${QUERY_FEED_GROUP}=${encodeURIComponent(group)}`).then(
      (r) => {
        this.groups.set(group, new Map((r?.signals ?? []).map((s) => [s.item, factsOf(s)])));
        this.version++;
        this.changed.emit();
      },
      (e: unknown) => {
        this.loading.delete(group);
        throw e;
      },
    );
    this.loading.set(group, p);
    return p;
  }

  /** 改一条: 没有真正变化返回 false 不发请求; 失败退回原值再抛错。 */
  async patch(group: string, key: string, change: FeedChange): Promise<boolean> {
    const before = this.get(group, key);
    const next = applyFeedSignal(before, { group, item: key, ...change }, Date.now());
    if (!next) return false;
    this.put(group, key, next);
    try {
      const r = await post([{ group, item: key, ...change }]);
      const s = r?.signals.find((x) => x.item === key);
      if (s) this.put(group, key, factsOf(s));
      return true;
    } catch (e) {
      this.put(group, key, before);
      throw e;
    }
  }

  /** 本机旧标记 (只存浏览器的 aioa.feed.marks) 一次性搬上来: 本群出现过的条目上传后从本机删掉, 全搬完删掉整个键。 */
  async migrate(group: string, keys: readonly string[]): Promise<void> {
    const saved = readLegacy();
    if (!saved || !this.loaded(group)) return;
    const { patches, rest } = legacyUpload(saved, group, keys, (k) => this.get(group, k));
    if (patches.length) {
      const r = await post(patches);
      for (const s of r?.signals ?? []) this.put(group, s.item, factsOf(s));
    }
    if (legacyEmpty(rest)) localStorage.removeItem(LEGACY_MARKS_KEY);
    else localStorage.setItem(LEGACY_MARKS_KEY, JSON.stringify(rest));
  }
}

export const feedSignals = new FeedSignals();
