import { HOST_PAGES, isHostPageId, type HostPageIn, type MountDecl } from "@hx-aioa/protocol";

// 资源子项 (#1359, 切点 ui.shell.nav): 宿主 core 条目 + 本账号 res.nav 挂载按 HOST_PAGES 转成子项, 宿主做主人过滤
export type ResHost = HostPageIn<"res.nav">;
export type ResNavEntry = { host: ResHost; id: string; label: string; path: string; order: number; owner: boolean; icon?: string };
type ResMount = Pick<MountDecl, "host" | "title" | "order" | "icon" | "slot">;

// 宿主自己的条目: CF 额度读本部署的 CF 账号用量, 不归任何插件
const CORE_RES: readonly ResMount[] = [{ slot: "res.nav", host: "res.cf", title: "CF 额度", order: 20 }];

const entryOf = (m: ResMount): ResNavEntry | null => {
  if (!isHostPageId(m.host) || HOST_PAGES[m.host].slot !== "res.nav") return null;
  const def = HOST_PAGES[m.host] as { path: string; navId: string; owner?: true };
  return { host: m.host as ResHost, id: def.navId, label: m.title, path: def.path, order: m.order ?? 0, owner: !!def.owner, ...(m.icon ? { icon: m.icon } : {}) };
};

/** 有序子项: 同一原生页只留排在前面的一个; 非主人看不到只给主人的。 */
export function resNav(mounts: readonly ResMount[], owner: boolean): ResNavEntry[] {
  const all = [...CORE_RES, ...mounts.filter((m) => isHostPageId(m.host) && !("core" in HOST_PAGES[m.host]))]
    .flatMap((m) => entryOf(m) ?? [])
    .sort((a, b) => a.order - b.order || a.host.localeCompare(b.host));
  const seen = new Set<string>();
  return all.filter((e) => !seen.has(e.host) && (seen.add(e.host), !e.owner || owner));
}
