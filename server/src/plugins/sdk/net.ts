const PREFIX = "net:";
const MAX_HOPS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** 清单 net: 权限 -> 允许的主机判定; net:* 放行全部, net:*.example.com 放行子域, 本机地址也要声明 (如 net:localhost)。 */
export function hostMatcher(perms: readonly string[]): (host: string) => boolean {
  const rules = perms.filter((p) => p.startsWith(PREFIX)).map((p) => p.slice(PREFIX.length).toLowerCase());
  if (rules.includes("*")) return () => true;
  return (host) => {
    const h = host.toLowerCase();
    return rules.some((r) => (r.startsWith("*.") ? h.endsWith(r.slice(1)) : h === r));
  };
}

export class NetDenied extends Error {}

/**
 * 按清单约束出网的 fetch: 每一跳都查主机, 重定向由这里逐跳跟 (最多 5 跳), 跳到没声明的主机就拒绝;
 * 调用方显式要 redirect: "manual" 时原样返回 3xx。
 */
export function guardedFetch(id: string, perms: () => readonly string[], base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const allow = hostMatcher(perms());
    const manual = init?.redirect === "manual";
    let url = new URL(input instanceof Request ? input.url : String(input));
    let req: RequestInit | undefined = { ...init, redirect: "manual" };
    let body: Request | URL = input instanceof Request ? input : url;
    for (let hop = 0; ; hop++) {
      if (!allow(url.hostname)) throw new NetDenied(`插件 ${id} 没有声明 net:${url.hostname} 权限`);
      const res = await base(body, req);
      const to = res.headers.get("location");
      if (manual || !REDIRECTS.has(res.status) || !to) return res;
      if (hop >= MAX_HOPS) throw new NetDenied(`插件 ${id} 的请求重定向超过 ${MAX_HOPS} 次`);
      url = new URL(to, url);
      body = url;
      // 303 与 POST 的 301/302 按浏览器惯例改成 GET 且丢掉请求体
      const toGet: boolean = res.status === 303 || ((res.status === 301 || res.status === 302) && (req?.method ?? "GET").toUpperCase() !== "GET");
      req = toGet ? { ...req, method: "GET", body: null } : req;
    }
  };
}
