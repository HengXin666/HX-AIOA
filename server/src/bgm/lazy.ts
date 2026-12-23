import type { PluginView, ViewFetch, ViewFetched } from "@hx-aioa/protocol";
import type { PluginContext, ViewClient } from "../plugins/sdk/types";
import type { BgmReq } from "./client";
import { ui } from "../plugins/sdk/view";
import { changed } from "./live";

// 渲染不等出网 (#1097): 缓存没命中的块先画加载中, 要取的数据记成 Need; 会直连的客户端 (net) 拿到 fetch 自己取,
// 其余由服务端在回包之后取, 取完推 pdata_sync 让界面重取。失败记一阵退避, 期间块上直接给错误与重试, 不反复出网
export class BgmPending extends Error {
  constructor() {
    super("正在从 bgm.tv 取");
  }
}

export type Need = {
  key: string;
  owner: string;
  load: () => Promise<unknown>;
  // 能交给客户端直连的公开请求与回包解析; 没有就只能服务端带令牌取
  ask?: { req: BgmReq; parse: (raw: unknown) => unknown };
};
export type Fail = { status: number; error: string; at: number };

const FLIGHT_MS = 15_000;
const BACKOFF_MS = 30_000;
// 同一实例里各账号的在途与失败; 实例被回收时一起丢掉, 只会多取一次
const flying = new Map<string, number>();
const fails = new Map<string, Fail>();
const issued = new Map<string, { n: Need; draw: unknown }>();
const ISSUED_MAX = 300;
let seq = 0;

const fk = (uid: string, key: string) => `${uid}\n${key}`;
const busy = (uid: string, key: string, now: number) => (flying.get(fk(uid, key)) ?? 0) > now - FLIGHT_MS;

/** 一次渲染收集的待取数据; uid 是渲染谁的界面。 */
export class Lazy {
  readonly needs: Need[] = [];
  constructor(
    readonly uid: string,
    readonly now: number,
    // 这次渲染的参数 (如搜索词), 交回后按它重画
    readonly draw: unknown = {},
  ) {}

  /** 退避中的失败; 没有就记下要取 (在途的不重复记)。 */
  want(n: Need): Fail | null {
    const f = fails.get(fk(this.uid, n.key));
    if (f && this.now - f.at < BACKOFF_MS) return f;
    if (!busy(this.uid, n.key, this.now) && !this.needs.some((x) => x.key === n.key)) this.needs.push(n);
    return null;
  }
}

export const failed = (uid: string, key: string, f: Fail) => (flying.delete(fk(uid, key)), fails.set(fk(uid, key), f));
export const landed = (uid: string, key: string) => (flying.delete(fk(uid, key)), fails.delete(fk(uid, key)));
/** 重试: 清掉这个账号的退避, 下一次渲染重新取。 */
export const clearFails = (uid: string) => {
  for (const k of fails.keys()) if (k.startsWith(`${uid}\n`)) fails.delete(k);
};

/** 交回的回包对应哪个 Need (一次性); 不认识的丢掉。 */
export function takeIssued(uid: string, key: string): { n: Need; draw: unknown } | null {
  const n = issued.get(fk(uid, key)) ?? null;
  issued.delete(fk(uid, key));
  return n;
}

/**
 * 渲染收尾: 会直连的客户端把能交出去的 Need 写进 fetch, 剩下的服务端在回包之后取 (load 自己写缓存与退避), 都落地后推一次重取。
 * run 负责一条 Need 的服务端取数 (成功写缓存, 失败记退避), 由 service 给。
 */
export function settle(v: PluginView, lazy: Lazy, client: ViewClient | undefined, ctx: PluginContext | undefined, run: (n: Need) => Promise<void>): PluginView {
  const out: ViewFetch[] = [];
  const rest: Need[] = [];
  for (const n of lazy.needs) {
    flying.set(fk(lazy.uid, n.key), lazy.now);
    if (client?.net && n.ask) {
      const key = `b${++seq}`;
      if (issued.size >= ISSUED_MAX) issued.delete(issued.keys().next().value!);
      issued.set(fk(lazy.uid, key), { n, draw: lazy.draw });
      out.push({ key, ...n.ask.req });
    } else rest.push(n);
  }
  if (rest.length) void Promise.allSettled(rest.map(run)).then(() => changed(ctx, lazy.uid));
  return out.length ? { ...v, fetch: out } : v;
}

/** 客户端交回的回包: 解析得了就是数据, 否则 null (交给服务端兜底)。 */
export function parseFetched(n: Need, got: ViewFetched): unknown {
  if (!got.ok || !got.body || !n.ask) return null;
  try {
    return n.ask.parse(JSON.parse(got.body));
  } catch {
    return null;
  }
}

/** 块还在取: 标题照常, 内容一行淡字, 不挡别的块。 */
export const loadingNodes = (title: string) => [ui.group(title, [ui.text("正在从 bgm.tv 取…", { tone: "muted", size: "s" })])];
