import { MAX_VIEW_FETCHED_BYTES, VIEW_FETCH_TIMEOUT_MS, type ViewFetch, type ViewFetched } from "@hx-aioa/protocol";

// 客户端出网 (#1097): 界面列的 fetch 用浏览器 (用户自己的网络) 直连, 不带 cookie; 超时或失败交回 ok: false, 由服务端兜底
export async function pullOne(f: ViewFetch, run: typeof fetch = fetch): Promise<ViewFetched> {
  try {
    const res = await run(f.url, { method: f.method ?? "GET", ...(f.headers ? { headers: f.headers } : {}), ...(f.body ? { body: f.body } : {}), credentials: "omit", signal: AbortSignal.timeout(VIEW_FETCH_TIMEOUT_MS) });
    const body = await res.text();
    const ok = res.ok && body.length <= MAX_VIEW_FETCHED_BYTES;
    return { key: f.key, ok, status: res.status, ...(ok ? { body } : {}) };
  } catch {
    return { key: f.key, ok: false, status: 0 };
  }
}

/** 这次界面里还没开始取的 fetch; started 记着本界面实例取过的 key, 同一个 key 只取一次。 */
export function freshFetches(list: readonly ViewFetch[] | undefined, started: Set<string>): ViewFetch[] {
  const out = (list ?? []).filter((f) => !started.has(f.key));
  for (const f of out) started.add(f.key);
  return out;
}
