import { extLinkOf, type ExtLink } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { currentUser } from "./auth";
import { cacheGet, cachePut } from "./cache";
import { CACHE_EXT_TITLES } from "./constants";
import { Emitter } from "./emitter";

// 外部链接胶囊的本机标题 (#1852, 切点 ui.chat.message.link 的数据): 只读本机已有的, 没命中不补, 永远不为它发请求 (不抓 og:title / favicon, 不加轮询)
// 来源: 打开过的 GitHub 页 (Github.tsx 拉到的 PR / issue / 运行 / 历史) 顺手写进来, 按账号存 IndexedDB kv 键 u:<uid>:extlink, 刷新后还在;
// 群名与议题标题不进这里, 画的时候直接读本机群列表与议题引用
export type ExtTitle = { title: string; state?: string; sub?: string; at: number };
// 最多记多少条, 超了按时间丢最旧的
const MAX = 2000;
const SAVE_MS = 1500;

class ExtTitles {
  readonly changed = new Emitter<void>();
  private map = new Map<string, ExtTitle>();
  private uid = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ver = 0;

  version = (): number => this.ver;
  get = (key: string | undefined): ExtTitle | undefined => (key ? this.map.get(key) : undefined);

  /** 换账号或首次用时从 kv 读一次 (本机读, 不是网络请求)。 */
  private ensure(): void {
    const uid = currentUser()?.id ?? "";
    if (uid === this.uid) return;
    // 换账号才清 (第一次从空变成有账号时保留已记的)
    if (this.uid) this.map.clear();
    this.uid = uid;
    if (!uid) return;
    void cacheGet<Record<string, ExtTitle>>(`u:${uid}:${CACHE_EXT_TITLES}`).then((saved) => {
      if (!saved || uid !== this.uid) return;
      for (const [k, v] of Object.entries(saved)) if (!this.map.has(k)) this.map.set(k, v);
      this.bump();
    });
  }

  /** 本机已经拿到的 url -> 标题 (GitHub 页等): 认得出键的才记, 有变化才存。 */
  learn(items: readonly { url: string; title: string; state?: string; sub?: string }[]): void {
    this.ensure();
    let dirty = false;
    const at = Date.now();
    for (const it of items) {
      const key = extLinkOf(it.url)?.key;
      if (!key || !it.title) continue;
      const old = this.map.get(key);
      if (old && old.title === it.title && old.state === it.state && old.sub === it.sub) continue;
      this.map.set(key, { title: it.title, state: it.state, sub: it.sub, at });
      dirty = true;
    }
    if (!dirty) return;
    this.bump();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), SAVE_MS);
  }

  /** 画胶囊前调一次: 保证读过 kv。 */
  touch(): void {
    this.ensure();
  }

  private save(): void {
    if (!this.uid) return;
    const rows = [...this.map.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, MAX);
    void cachePut(`u:${this.uid}:${CACHE_EXT_TITLES}`, Object.fromEntries(rows));
  }

  private bump(): void {
    this.ver++;
    this.changed.emit();
  }

  /** 自测用: 直接放几条。 */
  prime(items: readonly { key: string; title: string; state?: string; sub?: string }[]): void {
    for (const it of items) this.map.set(it.key, { title: it.title, state: it.state, sub: it.sub, at: 0 });
    this.bump();
  }
}

export const extTitles = new ExtTitles();
const subscribe = (fn: () => void) => extTitles.changed.on(fn);

/** 一条链接的本机标题, 没有就是 undefined。 */
export function useExtTitle(link: ExtLink | null): ExtTitle | undefined {
  useSyncExternalStore(subscribe, extTitles.version, extTitles.version);
  extTitles.touch();
  return extTitles.get(link?.key);
}

/** 本站域名: 部署的域名, 外加开发时的本机地址。 */
export const selfHosts = (): string[] => (typeof location === "undefined" ? [] : [location.host]);
