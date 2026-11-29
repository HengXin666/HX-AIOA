const PREFIX = "net:";
const LOCAL = new Set(["localhost", "127.0.0.1"]);

/** 清单 net: 权限 -> 允许的主机判定; net:* 放行全部, net:*.example.com 放行子域。 */
export function hostMatcher(perms: readonly string[]): (host: string) => boolean {
  const rules = perms.filter((p) => p.startsWith(PREFIX)).map((p) => p.slice(PREFIX.length).toLowerCase());
  if (rules.includes("*")) return () => true;
  return (host) => {
    const h = host.toLowerCase();
    return rules.some((r) => (r.startsWith("*.") ? h.endsWith(r.slice(1)) : h === r));
  };
}

export class NetDenied extends Error {}

/** 按清单约束出网的 fetch; 本机地址只给开发调试, 生产里 Workers 也连不到。 */
export function guardedFetch(id: string, perms: () => readonly string[], base: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!LOCAL.has(url.hostname) && !hostMatcher(perms())(url.hostname)) {
      return Promise.reject(new NetDenied(`插件 ${id} 没有声明 net:${url.hostname} 权限`));
    }
    return base(input, init);
  };
}
