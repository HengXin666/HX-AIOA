import { CODE_NEEDS_DEPLOY, OFFICIAL_SOURCE, SERVICE_PREFIX, cardOf, isExtPoint, isL2a, type PluginAllowInput, type PluginManifest } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_PLUGIN_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import type { AllowRow } from "./allow-store";
import { tenancyMismatch } from "./l2a";
import { pushPlugin } from "./notify";
import { privatePlugin } from "./private";
import { relocateMoved } from "./relocate";
import { autoUpgrade } from "./update";
import { themeSnapshot } from "./themes";


/** 放行失败且要带上冲突详情 (白名单冲突, 预算) 的错误。 */
export class AllowFail extends ApiFail {
  constructor(status: number, code: string, text: string, readonly extra: Record<string, unknown>) {
    super(status, code, text);
  }
}

// guard: 自动放行 (#202) 用, 拿真正要写进白名单的那份清单判断; 返回原因就拒绝
export type AllowOpts = PluginAllowInput & { auto?: boolean; guard?: (prev: AllowRow | undefined, m: PluginManifest) => string | null };
export type AllowWho = { by: string; owner: boolean };

// 默认提供者只能是这个插件自己提供的单选扩展点或服务
function badDefault(m: PluginManifest, d: string): boolean {
  if (d.startsWith(SERVICE_PREFIX)) return !Object.hasOwn(m.provides ?? {}, d);
  return !(isExtPoint(d) && cardOf(d) === "single" && (m.contributes?.[d] ?? []).length > 0);
}

/**
 * 放行市场当前版本: 手动 (PUT /plugin-allow/{id}) 与始终信任的自动放行共用这一套检查, 不让两套规则漂移。
 * 失败抛 ApiFail (冲突带详情的抛 AllowFail); 成功后推 plugin_update, 已装且开着自动更新的换上新版。
 */
export async function applyAllow(core: Core, id: string, who: AllowWho, body: AllowOpts): Promise<{ row: AllowRow; requests: unknown; total: number }> {
  const conflict = (text: string) => new ApiFail(409, CODE_CONFLICT, text);
  if (core.kernel.get(id)?.meta.dev) throw conflict(`${id} 被一个开发插件占用, 主人可以先撤销它`);
  // 官方源放行绕过缓存拿最新; 第三方按管理员看过的那份 (digest) 放行, 内容变了就拒绝
  const cached = await core.market.sourceOf(id);
  // 先拦再拉: 别的管理员不能借主人的令牌拉私有内容
  if (!who.owner && privatePlugin(core, id, cached.id)) throw new ApiFail(403, CODE_FORBIDDEN, `${id} 来自主人的私有源, 只有主人能放行`);
  const { m: manifest, src } = await core.market.manifestAt(id, cached.official ? "fresh" : "latest");
  // 官方源搬到主人私有源的 (#124) 不算换作者: 就地换源后按更新处理, 启用与数据保留
  if (who.owner && src.private) await relocateMoved(core, id);
  const prevRow = core.kernel.get(id);
  const was = prevRow?.meta.source ?? OFFICIAL_SOURCE;
  // 换源等于换作者: 必须先撤销旧的再放行, 不能当成 "更新"
  if (prevRow && was !== src.id) throw conflict(`${id} 现在来自另一个市场源 (${src.name}), 先撤销旧的再放行`);
  if (manifest.server && !isL2a(id)) throw new ApiFail(409, CODE_NEEDS_DEPLOY, `${id} 带服务端代码, 要先合进仓库并部署后才能放行`);
  // 清单 tenancy (#198, #200): 只能是按账号独享, 服务端插件的声明还要与部署代码一致
  const mismatch = tenancyMismatch(manifest);
  if (mismatch) throw conflict(mismatch);
  if (body.version && body.version !== manifest.version) throw conflict(`市场当前是 ${manifest.version}, 只能放行这个版本`);
  const blocked = body.guard?.(prevRow, manifest);
  if (blocked) throw new ApiFail(409, CODE_TRUST_BLOCKED, blocked);
  // 纯主题插件可以没有提示词; 主题文件解析不过不放行
  const prompt = manifest.prompt ? await core.market.file(id, manifest.prompt, src.official) : "";
  const themes = await themeSnapshot(core, id, manifest, !!src.official);
  if (src.official) {
    // 两次拉取之间市场可能换了版本, 再核对一次, 免得存下 "旧清单配新提示词"
    if ((await core.market.manifest(id, "fresh")).version !== manifest.version) throw conflict("市场正在更新, 稍后再放行");
  } else if (!body.auto && body.digest !== (await core.market.digest(id))) throw conflict("插件内容和你在详情里看到的不一致, 重新打开详情再放行");
  const defaults = Array.isArray(body.defaults) ? body.defaults.filter((d): d is string => typeof d === "string") : (prevRow?.meta.defaults ?? []);
  const bad = defaults.find((d) => badDefault(manifest, d));
  if (bad) throw new ApiFail(400, CODE_BAD_REQUEST, `${id} 不提供单选扩展点或服务 ${bad}`);
  const meta = { id, version: manifest.version, name: manifest.name, by: who.by, at: Date.now(), ...(defaults.length ? { defaults } : {}), ...(src.official ? {} : { source: src.id }), ...(src.private ? { private: true as const } : {}), ...(body.auto ? { auto: true as const } : {}) };
  const row: AllowRow = { meta, manifest, prompt, ...themes };
  const result = core.kernel.check(row);
  if (result.conflicts.length) throw new AllowFail(409, CODE_PLUGIN_CONFLICT, `${id} 与白名单冲突, 没有放行`, { conflicts: result.conflicts, requests: result.requests, total: result.total });
  const prev = core.kernel.get(id)?.meta.version;
  core.kernel.put(row);
  pushPlugin(core, id, prev ? "updated" : "allowed", { version: manifest.version });
  await autoUpgrade(core, id);
  return { row: core.kernel.get(id)!, requests: result.requests, total: result.total };
}

// 自动放行被护栏拦下 (提权或大版本): 要主人手动放行
export const CODE_TRUST_BLOCKED = "plugin_trust_blocked";
