import {
  MAX_INDEX_TEXT,
  MAX_PLUGIN_TEXT,
  MAX_SOURCES,
  GH_SERVICE,
  LOCAL_SOURCE,
  LOCAL_SOURCE_NAME,
  OFFICIAL_SOURCE,
  PLUGIN_INDEX_FILE,
  PLUGIN_MANIFEST_FILE,
  isL2a,
  isNsPluginId,
  officialOnly,
  checkManifest,
  clientFieldsError,
  parseMarketLink,
  resolvePluginId,
  type MarketSource,
  type PluginEntry,
  type PluginIndex,
  type PluginManifest,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { type ImportRow, ImportStore, importMeta } from "./import-store";
import { IDX, MarketStore } from "./market-store";
import { showFields } from "./show";
import { listedThemes } from "./themes";

// 官方市场就是仓库里的 plugins/ 目录, 公开只读
const DEFAULT_MARKET = "https://raw.githubusercontent.com/HengXin666/HX-AIOA/main/plugins";
// 索引每源 30 分钟最多拉一次 (落库, 休眠重启不重拉); 文件按版本缓存, 版本不变不再拉
const INDEX_TTL = 30 * 60_000;
// "最新" (管理员看详情, 放行) 10 秒内拉过的索引就算最新, 只重拉目标插件所在的源
const FRESH_REUSE = 10_000;
// 源连不上时隔 5 分钟再试, 期间用旧索引
const ERROR_TTL = 5 * 60_000;
const UA = "hx-aioa-server/1";
const CODE_MARKET = "market_unavailable";

type Loaded = { at: number; entries: Entry[]; error?: string; retry?: number };
type Entry = PluginEntry & { manifest?: unknown; assets?: Record<string, string>; themeFiles?: Record<string, unknown> };
export type Located = { src: MarketSource; entry: Entry };
// force 只在内部用: 不复用, 一定重拉
export type FetchMode = "cache" | "latest" | "fresh" | "force";

/** 读响应体, 超过上限就停, 不把整个大响应读进内存。 */
async function readCapped(res: Response, max: number, name: string): Promise<string> {
  const tooBig = () => new ApiFail(502, CODE_MARKET, `${name} 超过 ${max} 字`);
  if (Number(res.headers.get("content-length") ?? 0) > max * 4) throw tooBig();
  const reader = res.body?.getReader();
  if (!reader) return "";
  const dec = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    if (text.length > max) {
      await reader.cancel().catch(() => undefined);
      throw tooBig();
    }
  }
  return text + dec.decode();
}

/** 二进制版: 图片 (#203) 走这个, 超过上限就停。 */
async function readCappedBytes(res: Response, max: number, name: string): Promise<Uint8Array> {
  const tooBig = () => new ApiFail(502, CODE_MARKET, `${name} 超过 ${max} 字节`);
  if (Number(res.headers.get("content-length") ?? 0) > max) throw tooBig();
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      throw tooBig();
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.byteLength));
  return out;
}

export async function fetchText(url: string, max: number, token?: string): Promise<string> {
  const name = url.split("/").slice(-2).join("/");
  return readCapped(await fetchOk(url, name, token), max, name);
}

async function fetchOk(url: string, name: string, token?: string): Promise<Response> {
  const headers: Record<string, string> = { "User-Agent": UA, ...(token ? { Authorization: `token ${token}` } : {}) };
  // 带令牌时不跟随跳转, 免得令牌被带到别的主机
  const res = await fetch(url, { headers, redirect: token ? "manual" : "follow" }).catch(() => null);
  if (!res) throw new ApiFail(502, CODE_MARKET, "插件市场暂时连不上");
  if (token && res.status >= 300 && res.status < 400) throw new ApiFail(502, CODE_MARKET, `${name} 要求跳转, 私有源不跟随`);
  // 跟随跳转后必须还是 https (本机开发源除外, 它本来就是 http)
  if (res.url && !res.url.startsWith("https://") && new URL(res.url).origin !== new URL(url).origin) throw new ApiFail(502, CODE_MARKET, `${name} 跳转到了非 https 地址`);
  if (res.status === 404) throw new ApiFail(404, CODE_NOT_FOUND, `市场里没有 ${name}`);
  if (!res.ok) throw new ApiFail(502, CODE_MARKET, `插件市场返回 HTTP ${res.status}`);
  return res;
}

function parseIndex(text: string): { name?: string; entries: Entry[] } {
  const raw = JSON.parse(text) as Partial<PluginIndex>;
  const entries = Array.isArray(raw.plugins) ? raw.plugins.filter((p): p is Entry => !!p && typeof p.id === "string" && typeof p.version === "string") : [];
  return { ...(typeof raw.name === "string" ? { name: raw.name } : {}), entries };
}

/**
 * 第三方源只收带命名空间的新 id: 不能是官方命名空间, 旧 id 别名, 服务端插件。
 * 私有源是主人自己的仓库 (只有主人能加, 用主人的令牌读), 可以接手官方命名空间与这次部署里的服务端插件 (#124)。
 */
export function entryBad(id: string, src: Pick<MarketSource, "official" | "private">): string | null {
  if (src.official) return null;
  if (!isNsPluginId(id) || resolvePluginId(id) !== id) return "id 要写成 <作者>.<名字>";
  if (src.private) return null;
  if (officialOnly(id)) return "官方命名空间";
  return isL2a(id) ? "id 要写成 <作者>.<名字>" : null;
}

/** 索引里的端字段 (#156): 格式不对就当没写 (按 ["android"]), 不让第三方源的脏数据进列表。 */
function clientSide(clients: unknown, engines: unknown): Pick<PluginEntry, "clients" | "engines"> {
  const eng = typeof engines === "object" && engines !== null && !Array.isArray(engines) ? (engines as Record<string, unknown>) : undefined;
  if (clientFieldsError({ clients, engines: eng }) !== null) return {};
  return { ...(clients !== undefined ? { clients: clients as PluginEntry["clients"] } : {}), ...(eng && typeof eng.aioa === "string" ? { engines: eng as PluginEntry["engines"] } : {}) };
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 导入的插件在索引里的条目: 内嵌清单只给展示与分面用, 放行仍读 plugin.json。 */
function importEntry(r: ImportRow): Entry {
  const m = JSON.parse(r.manifest) as Partial<PluginManifest>;
  const pick = { icon: m.icon, author: m.author, tags: m.tags, clients: m.clients, engines: m.engines, tenancy: m.tenancy };
  const extra = Object.fromEntries(Object.entries(pick).filter(([, v]) => v !== undefined));
  return { id: r.id, name: r.name, summary: m.summary ?? "", version: r.version, ...extra, manifest: m };
}

/** 多源市场: 只在有人打开市场, 看详情或放行时拉, 结果落库按版本复用。 */
export class Market {
  private readonly store: MarketStore;
  readonly imports: ImportStore;
  private readonly loaded = new Map<string, Loaded>();
  private readonly skipped = new Map<string, string[]>();
  private readonly counts = new Map<string, number>();
  // 同一个源同时只拉一次: DO 在 await 期间会交错处理别的请求
  private readonly inflight = new Map<string, Promise<Loaded>>();

  constructor(
    private readonly base: string | undefined,
    sql: SqlStorage,
    // 私有源用部署的 GitHub 授权 (主人的令牌) 读取
    private readonly ghToken: () => Promise<string> = () => Promise.reject(new ApiFail(409, CODE_BAD_REQUEST, "没有 GitHub 授权")),
  ) {
    this.store = new MarketStore(sql);
    this.imports = new ImportStore(sql);
  }

  /** 本机 http 只在官方源本身指向本机时放行 (本地开发与 e2e)。 */
  localDev(): boolean {
    return /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(this.official().url);
  }

  /** 本地导入源 (#118): 有导入的插件才出现, 排在最后, 撞名时让给别的源。 */
  private local(): MarketSource[] {
    const list = this.imports.list();
    if (!list.length) return [];
    return [{ id: LOCAL_SOURCE, name: LOCAL_SOURCE_NAME, url: "", link: "", local: true, added: 0, imports: list.map(importMeta) }];
  }

  /** 导入或更新之后: 本地源的索引与这个插件的文件缓存作废。 */
  importChanged(id: string): void {
    this.loaded.delete(LOCAL_SOURCE);
    this.store.dropPlugin(LOCAL_SOURCE, id);
  }

  private official(): MarketSource {
    const url = (this.base || DEFAULT_MARKET).replace(/\/+$/, "");
    return { id: OFFICIAL_SOURCE, name: "官方", url, link: url, official: true, added: 0 };
  }

  /** 官方源在前, 其余按添加顺序; 带最近一次拉取的状态。 */
  sources(): MarketSource[] {
    return [this.official(), ...this.store.sources(), ...this.local()].map((s) => {
      const l = this.loaded.get(s.id);
      const skipped = this.skipped.get(s.id);
      const count = this.counts.get(s.id) ?? l?.entries.length;
      return { ...s, ...(l ? { at: l.at, count } : {}), ...(l?.error ? { error: l.error } : {}), ...(skipped?.length ? { skipped } : {}) };
    });
  }

  /** 私有源 (主人的私有仓库): 没放行的插件只有主人看得到; 放行后每个账号自己启用 (#200)。 */
  isPrivate(sourceId: string | undefined): boolean {
    return !!sourceId && this.privateSources().has(sourceId);
  }

  privateSources(): Set<string> {
    return new Set(this.store.sources().filter((s) => s.private).map((s) => s.id));
  }

  errors(): string[] {
    return this.sources().filter((s) => s.error).map((s) => `${s.name}: ${s.error}`);
  }

  /** 读源里的文件; 私有源带上 GitHub 授权。 */
  private async get(src: Pick<MarketSource, "url" | "private" | "local">, path: string, max: number): Promise<string> {
    if (src.local) return this.localFile(path);
    return fetchText(`${src.url}/${path}`, max, src.private ? await this.ghToken() : undefined);
  }

  /** 本地源的文件: plugin.json, 清单里写的提示词与介绍; 别的一律没有。 */
  private localFile(path: string): string {
    const at = path.indexOf("/");
    const row = this.imports.get(path.slice(0, at));
    const name = path.slice(at + 1);
    if (row && name === PLUGIN_MANIFEST_FILE) return row.manifest;
    const m = row ? (JSON.parse(row.manifest) as Partial<PluginManifest>) : {};
    if (row && name === m.prompt) return row.prompt;
    if (row && name === m.readme) return row.readme;
    throw new ApiFail(404, CODE_NOT_FOUND, `市场里没有 ${path}`);
  }

  /**
   * 加一个源: 依次试候选目录的 index.json (最多两次请求), 第一个能解析的就是。
   * 公开读全是 404 的 GitHub 仓库, 主人加时再用 GitHub 授权试一遍, 读到了就记为私有源。
   */
  async addSource(link: string, owner = false): Promise<MarketSource> {
    // 本机 http 只在官方源本身指向本机时放行 (本地开发与 e2e)
    const p = parseMarketLink(link, this.localDev());
    if (typeof p === "string") throw new ApiFail(400, CODE_BAD_REQUEST, p);
    const third = this.store.sources();
    if (third.length >= MAX_SOURCES) throw new ApiFail(400, CODE_BAD_REQUEST, `第三方源最多 ${MAX_SOURCES} 个`);
    if (p.id === OFFICIAL_SOURCE || p.id === LOCAL_SOURCE || third.some((s) => s.id === p.id)) throw new ApiFail(409, CODE_CONFLICT, "这个源已经加过了");
    let last = "";
    let missing = true;
    const tries = p.candidates.map((url) => ({ url }) as { url: string; private?: true });
    // 只有主人能用私有源: 令牌是主人的, 不能让别的管理员借它读主人的私有仓库
    if (owner && p.github) tries.push(...p.candidates.map((url) => ({ url, private: true as const })));
    for (const t of tries) {
      // 公开读有非 404 的失败 (网络, 格式) 就不再用令牌试, 报公开读的原因
      if (t.private && !missing) break;
      try {
        const text = await this.get(t, PLUGIN_INDEX_FILE, MAX_INDEX_TEXT);
        const idx = parseIndex(text);
        const now = Date.now();
        const src: MarketSource = { id: p.id, name: idx.name ?? p.name, url: t.url, link: link.trim(), added: now, ...(t.private ? { private: true } : {}) };
        this.store.putSource(src);
        this.store.put(IDX + src.id, text, now);
        this.keep(src.id, text, now);
        // 只为算出接受数与跳过原因; 别的源坏了不影响这次添加
        await this.merged().catch(() => []);
        return this.sources().find((s) => s.id === src.id)!;
      } catch (e) {
        if (!t.private) {
          last = e instanceof Error ? e.message : String(e);
          missing &&= e instanceof ApiFail && e.status === 404;
        } else if (!(e instanceof ApiFail && e.status === 404)) last = `${last}; 用 GitHub 授权读也失败: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    // GitHub 对无效令牌读私有仓库也回 404, 分不出 "没有" 和 "没权限"
    const hint = owner && p.github && missing ? "; 如果是私有仓库, 先确认 GitHub 授权有效 (插件市场里的 GitHub 授权)" : "";
    throw new ApiFail(400, CODE_BAD_REQUEST, `没找到能用的 index.json: ${last}${hint}`);
  }

  removeSource(id: string): boolean {
    if (id === OFFICIAL_SOURCE || id === LOCAL_SOURCE) return false;
    for (const m of [this.loaded, this.skipped, this.counts]) m.delete(id);
    return this.store.dropSource(id);
  }

  private keep(id: string, text: string, at: number, error?: string, retry?: number): Loaded {
    const l: Loaded = { at, entries: parseIndex(text).entries, ...(error ? { error, retry } : {}) };
    this.loaded.set(id, l);
    return l;
  }

  private keepLocal(): Loaded {
    const list = this.imports.list();
    const l: Loaded = { at: Math.max(0, ...list.map((r) => r.at)), entries: list.map(importEntry) };
    this.loaded.set(LOCAL_SOURCE, l);
    return l;
  }

  /** 一个源的索引: 内存 → 库 → 网络; 拉失败时用旧的 (时间仍是旧索引的) 并记下原因, 5 分钟后再试。 */
  private load(src: MarketSource, mode: FetchMode): Promise<Loaded> {
    const now = Date.now();
    // 本地源只读库, 不发请求, 每次现算
    if (src.local) return Promise.resolve(this.keepLocal());
    const mem = this.loaded.get(src.id);
    if (mem) {
      const fresh = mode === "cache" ? now - mem.at < INDEX_TTL : mode === "force" ? false : now - mem.at < FRESH_REUSE;
      if (mode !== "force" && (mem.retry ? now < mem.retry : fresh)) return Promise.resolve(mem);
    }
    const row = this.store.get(IDX + src.id);
    if (mode === "cache" && !mem && row && now - row.at < INDEX_TTL) return Promise.resolve(this.keep(src.id, row.v, row.at));
    const busy = this.inflight.get(src.id);
    if (busy) return busy;
    const job = (async () => {
      try {
        const text = await this.get(src, PLUGIN_INDEX_FILE, MAX_INDEX_TEXT);
        parseIndex(text);
        // 内容没变不重写 (#1388): 新鲜时间只记内存, 实例回收后按库里的旧时间再拉一次网络, 不多写库
        if (row?.v !== text) this.store.put(IDX + src.id, text, now);
        return this.keep(src.id, text, now);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        if (row) return this.keep(src.id, row.v, row.at, why, now + ERROR_TTL);
        const l: Loaded = { at: now, entries: [], error: why, retry: now + ERROR_TTL };
        this.loaded.set(src.id, l);
        return l;
      } finally {
        this.inflight.delete(src.id);
      }
    })();
    this.inflight.set(src.id, job);
    return job;
  }

  /** 合并各源: 先出现的 id 为准; 第三方源的 id 要带自己的命名空间。only: 只按 mode 重拉这个源, 别的走缓存。 */
  private async merged(mode: FetchMode = "cache", only?: string): Promise<Located[]> {
    const out: Located[] = [];
    const seen = new Map<string, string>();
    for (const src of this.sources()) {
      const skipped: string[] = [];
      const loaded = await this.load(src, only && only !== src.id ? "cache" : mode);
      for (const entry of loaded.entries) {
        const bad = entryBad(entry.id, src);
        if (bad) skipped.push(`${entry.id}: ${bad}`);
        else if (seen.has(entry.id)) skipped.push(`${entry.id}: 与 ${seen.get(entry.id)} 撞名`);
        else {
          seen.set(entry.id, src.id);
          out.push({ src, entry });
        }
      }
      this.skipped.set(src.id, skipped);
      this.counts.set(src.id, loaded.entries.length - skipped.length);
    }
    // 一个源坏了不影响别的源; 全都拉不到才算市场不可用
    const errors = this.errors();
    if (!out.length && errors.length) throw new ApiFail(502, CODE_MARKET, errors.join("; "));
    return out;
  }

  /** 给客户端的列表: 去掉内嵌清单, 标上来源。 */
  async index(mode: FetchMode = "cache"): Promise<PluginEntry[]> {
    return (await this.merged(mode)).map(({ src, entry }) => {
      const { manifest: _m, assets: _a, themeFiles: _tf, themes: _th, clients, engines, tags: _t, category: _c, iconUrl: _i, facets: _f, ...e } = entry;
      const side = clientSide(clients, engines);
      return { ...e, ...side, ...showFields({ src, entry: { ...entry, ...side } }), ...listedThemes({ src, entry }), source: src.id, ...(src.official ? {} : { sourceName: src.name }) };
    });
  }

  private async locate(id: string, mode: FetchMode): Promise<Located> {
    const find = (list: Located[]) => list.find((l) => l.entry.id === id);
    let hit = find(await this.merged());
    // 要最新时只重拉它所在的源; 缓存里没有 (可能是新上架的) 才各源都拉
    if (mode !== "cache") hit = find(await this.merged(mode, hit?.src.id));
    if (!hit) throw new ApiFail(404, CODE_NOT_FOUND, `市场里没有 ${id}`);
    return hit;
  }

  /** 按缓存找条目 (#203 图片代理与详情的展示字段用), 不额外拉。 */
  async located(id: string): Promise<Located> {
    return this.locate(id, "cache");
  }

  /** 插件目录里的一张图: 只读, 不落库 (边缘缓存由调用方做); 私有源带主人令牌。 */
  async asset(src: MarketSource, id: string, path: string, max: number): Promise<Uint8Array> {
    const name = `${id}/${path}`;
    if (src.local) throw new ApiFail(404, CODE_NOT_FOUND, `导入的插件没有图片 ${name}`);
    return readCappedBytes(await fetchOk(`${src.url}/${name}`, name, src.private ? await this.ghToken() : undefined), max, name);
  }

  async sourceOf(id: string): Promise<MarketSource> {
    return (await this.locate(id, "cache")).src;
  }

  /**
   * 官方源已经没有, 改由主人私有源提供的插件 (按缓存, 不多拉): id → 私有源。
   * 官方源本次拉取出错时一律不算, 免得官方暂时连不上被误判成搬走了。
   */
  async movedToPrivate(ids: string[]): Promise<Map<string, MarketSource>> {
    const out = new Map<string, MarketSource>();
    if (!ids.length) return out;
    const list = await this.merged().catch(() => [] as Located[]);
    if (this.loaded.get(OFFICIAL_SOURCE)?.error) return out;
    for (const { src, entry } of list) if (src.private && ids.includes(entry.id)) out.set(entry.id, src);
    return out;
  }

  /**
   * cache: 全走缓存; latest: 重拉所在源的索引 (10 秒内复用), 文件版本没变仍用缓存, 管理员看详情用;
   * fresh: 全部重拉, 官方源放行时用。内嵌清单只信官方源 (CI 保证与 plugin.json 一致), 第三方一律读 plugin.json。
   * 返回清单和它所在的源 (放行记来源用同一份, 不另查)。
   */
  async manifestAt(id: string, mode: FetchMode = "cache"): Promise<{ m: PluginManifest; src: MarketSource }> {
    const fresh = mode === "fresh" || mode === "force";
    let { src, entry } = await this.locate(id, mode);
    if (!fresh && src.official && entry.manifest) return { m: this.check(id, entry.manifest, src), src };
    const key = (e: Entry, s: MarketSource) => `f:${s.id}:${id}@${e.version}/${PLUGIN_MANIFEST_FILE}`;
    const row = fresh ? null : this.store.get(key(entry, src));
    if (row) return { m: this.check(id, JSON.parse(row.v), src), src };
    let text = await this.get(src, `${id}/${PLUGIN_MANIFEST_FILE}`, MAX_PLUGIN_TEXT);
    let m = this.check(id, JSON.parse(text), src);
    // 索引和清单在 CDN 上各缓存各的, 可能一新一旧: 强制重拉索引和清单各一次再比, 对上了才写缓存
    if (m.version !== entry.version) {
      ({ src, entry } = await this.locate(id, "force"));
      text = await this.get(src, `${id}/${PLUGIN_MANIFEST_FILE}`, MAX_PLUGIN_TEXT);
      m = this.check(id, JSON.parse(text), src);
    }
    if (m.version !== entry.version) {
      const why = src.official ? "市场正在更新, 稍后再试" : "等源的作者修好";
      throw new ApiFail(409, CODE_CONFLICT, `${id} 的索引版本 ${entry.version} 与清单 ${m.version} 不一致, ${why}`);
    }
    this.store.put(key(entry, src), text, Date.now());
    return { m, src };
  }

  async manifest(id: string, mode: FetchMode = "cache"): Promise<PluginManifest> {
    return (await this.manifestAt(id, mode)).m;
  }

  private check(id: string, raw: unknown, src: MarketSource): PluginManifest {
    // 与市场 CI 同一套校验 (#156): 格式, 端声明, 能力表; 不查构建号是否发布过 (部署的能力表可能比客户端旧)
    const r = checkManifest(raw);
    if (r.errors.length || !r.manifest) throw new ApiFail(400, CODE_BAD_REQUEST, `插件 ${id} 的 plugin.json 有误: ${r.errors.join("; ")}`);
    const m = r.manifest;
    if (m.id !== id) throw new ApiFail(400, CODE_BAD_REQUEST, `插件目录 ${id} 与 plugin.json 的 id 不一致`);
    // 服务端代码只能编进部署, 第三方源不能带; 主人的私有源可以提供这次部署里已有的 (从官方源搬过去的)
    if (m.server && !src.official && !(src.private && isL2a(id))) throw new ApiFail(400, CODE_BAD_REQUEST, `${id} 声明了服务端代码, 只有官方源能提供`);
    return m;
  }

  /**
   * 介绍与提示词, 按 "源 + 插件 + 索引里的版本" 缓存; fresh 时重拉并覆盖。
   * 版本内的文件无法自证版本: CDN 不同步时可能缓存到旧内容, 管理员在市场源页 "立即刷新" 会清掉文件缓存。
   */
  async file(id: string, name: string, fresh = false): Promise<string> {
    const { src, entry } = await this.locate(id, fresh ? "fresh" : "cache");
    const key = `f:${src.id}:${id}@${entry.version}/${name}`;
    const row = fresh ? null : this.store.get(key);
    if (row) return row.v;
    const text = await this.get(src, `${id}/${name}`, MAX_PLUGIN_TEXT);
    this.store.put(key, text, Date.now());
    return text;
  }

  /** 管理员手动刷新: 每个源强制重拉索引, 清掉文件缓存。 */
  async refresh(): Promise<void> {
    this.store.dropFiles();
    await this.merged("force").catch(() => []);
  }

  /** 清单 + 提示词的摘要: 第三方插件放行时核对, 保证放行的就是管理员在详情里看过的那份。 */
  async digest(id: string): Promise<string> {
    const m = await this.manifest(id);
    return sha256(JSON.stringify(m) + "\n" + (m.prompt ? await this.file(id, m.prompt) : ""));
  }
}

/** 私有源用主人的 GitHub 授权读; 经服务表找 service:gh.issues 的提供者, 内核不点名具体插件。 */
export function marketToken(core: Core): Promise<string> {
  const gh = core.l2a.service<{ token(): Promise<string> }>(core.users.ownerId(), GH_SERVICE);
  return gh ? gh.token() : Promise.reject(new ApiFail(409, CODE_CONFLICT, "私有源要用 GitHub 授权读取, 请先启用 GitHub 授权插件"));
}
