import { API_V1 } from "./constants";
import type { PluginManifest } from "./plugin";
import { cardOf, isExtPoint, isServerPoint, type ExtPoint } from "./plugin-v2";
import { sameTenancy } from "./plugin-tenancy";
import { shareEscalations } from "./plugin-share";
import { cmpVer, parseVer } from "./semver";

// 始终信任 (#202, 设计见 docs/design/plugin-market-v2.md 第 1 节): 主人对已放行插件打开后, 市场出新版且没有提权时服务端自动放行
export const PATH_PLUGIN_TRUST_LIST = `${API_V1}/plugin-trust`;
export const PATH_PLUGIN_TRUST = `${API_V1}/plugin-trust/{id}`;

// major: 大版本也自动放行 (默认不); via: 由整源信任带上的 (源 id), 关掉要去市场源页关整源
export type PluginTrust = { id: string; by: string; at: number; major?: true; via?: string };
// 整源信任 (#203, 只给主人的私有源): 该源已放行的插件都按始终信任处理, 护栏与单个插件完全一样
export const PATH_PLUGIN_TRUST_SOURCE_ROOT = `${API_V1}/plugin-trust-source`;
export const PATH_PLUGIN_TRUST_SOURCE = `${PATH_PLUGIN_TRUST_SOURCE_ROOT}/{id}`;
export type SourceTrust = { by: string; at: number; major?: true };
// PUT /plugin-trust-source/{id} 的返回: 打开时立即检查该源的插件一次
export type SourceTrustSet = { trust: SourceTrust; results: PluginTrustLog[] };
// PUT /plugin-trust/{id} 的请求体; DELETE 关掉
export type PluginTrustInput = { major?: boolean };
// allowed: 已自动放行; blocked: 提权或大版本, 要主人手动放行; failed: 检查没过 (连续几次)
export const TRUST_RESULTS = ["allowed", "blocked", "failed"] as const;
export type TrustResult = (typeof TRUST_RESULTS)[number];
export type PluginTrustLog = { id: string; at: number; from: string; to: string; result: TrustResult; why?: string };
export type PluginTrustView = { trust: PluginTrust[]; log: PluginTrustLog[] };
// PUT 的返回: 打开时立即检查一次, 有结果就带上
export type PluginTrustSet = { trust: PluginTrust; result?: PluginTrustLog };

const added = (prev: readonly string[] | undefined, next: readonly string[] | undefined): string[] => (next ?? []).filter((x) => !(prev ?? []).includes(x));
const keys = (...maps: (Record<string, unknown> | undefined)[]): string[] => maps.flatMap((m) => Object.keys(m ?? {}));

/** 接管型扩展点: 单选替换, 流水线改写, 服务端执行; 新增这些贡献算提权。 */
const takeover = (p: ExtPoint): boolean => cardOf(p) === "single" || cardOf(p) === "pipeline" || isServerPoint(p);

function takeovers(prev: PluginManifest, next: PluginManifest): string[] {
  const out: string[] = [];
  for (const [p, list] of Object.entries(next.contributes ?? {})) {
    if (!isExtPoint(p) || !takeover(p)) continue;
    const old = new Map((prev.contributes?.[p] ?? []).map((c) => [c.id, c]));
    for (const c of list ?? []) {
      const was = old.get(c.id);
      if (!was) out.push(`新接管扩展点 ${p} (${c.id})`);
      else {
        const more = added(was.writes, c.writes);
        if (more.length) out.push(`${p}/${c.id} 多写字段 ${more.join(", ")}`);
      }
    }
  }
  return out;
}

/**
 * 新版相对已放行版本的提权项; 空数组表示可以自动放行。
 * 算提权: 新权限 (含 net: 出网主机, data:read:), 新依赖服务, 新监听事件, 新接管扩展点, 新带服务端代码, 新带 Agent, tenancy 变化, 新共享资源或角色 (#204)。
 * 不算: clients / engines / builtWith (新端, 新构建号), 文案, 布局, 设置项, 集合, 命令。
 */
export function trustEscalations(prev: PluginManifest, next: PluginManifest): string[] {
  const out: string[] = [];
  const perms = added(prev.permissions, next.permissions);
  if (perms.length) out.push(`新增权限 ${perms.join(", ")}`);
  const svc = added(keys(prev.requires, prev.optional), keys(next.requires, next.optional));
  if (svc.length) out.push(`新依赖服务 ${svc.join(", ")}`);
  const ev = added(prev.listens, next.listens);
  if (ev.length) out.push(`新监听事件 ${ev.join(", ")}`);
  out.push(...takeovers(prev, next));
  if (next.server && !prev.server) out.push("新带服务端代码");
  if (next.agent && !prev.agent) out.push("新带 Agent");
  if (prev.tenancy && !sameTenancy(prev.tenancy, next.tenancy)) out.push("适用范围 (tenancy) 变了");
  // 共享 (#204): 新声明可共享资源或多了角色, 等于让别的账号能碰到这个插件的数据
  out.push(...shareEscalations(prev.shares, next.shares));
  return out;
}

/** a 比 b 新; 认不出的版本号一律不算新。 */
export function newerVersion(a: string, b: string): boolean {
  const x = parseVer(a);
  const y = parseVer(b);
  return !!x && !!y && cmpVer(x, y) > 0;
}

/** 主版本号变了。 */
export function majorBump(from: string, to: string): boolean {
  const x = parseVer(from);
  const y = parseVer(to);
  return !!x && !!y && x[0] !== y[0];
}
