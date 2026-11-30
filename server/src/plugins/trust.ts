import { majorBump, newerVersion, trustEscalations, type PluginEntry, type PluginManifest, type PluginTrustLog, type SourceRef } from "@hx-aioa/protocol";
import { CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { messageInput } from "../api-events";
import { systemNotice } from "../system-notice";
import { CODE_TRUST_BLOCKED, applyAllow } from "./allow-apply";
import type { AllowRow } from "./allow-store";
import type { TrustRow } from "./trust-store";

// 始终信任 (#202): cron 每 30 分钟与打开信任时各跑一次; 没有信任项时什么都不拉
const NOTICE: SourceRef = { id: "system:plugin-trust", name: "插件自动放行", icon: "shield-check" };
// 检查没过 (非提权) 的同一版本连续几次才算失败并通知; 之前当作暂时的 (市场正在更新等)
const MAX_FAILS = 3;

/** 护栏: 只升不降, 大版本看开关, 不提权。拿的是真正要写进白名单的清单。 */
export function trustGuard(t: TrustRow) {
  return (prev: AllowRow | undefined, m: PluginManifest): string | null => {
    if (!prev) return "还没放行过, 第一次要手动放行";
    // 拉到的比已放行的旧 (CDN 不同步): 当作暂时的, 下一轮再看
    if (!newerVersion(m.version, prev.meta.version)) throw new ApiFail(409, CODE_CONFLICT, `市场版本 ${m.version} 不高于已放行的 ${prev.meta.version}`);
    if (!t.major && majorBump(prev.meta.version, m.version)) return `大版本 v${prev.meta.version} → v${m.version}, 没开 "含大版本"`;
    const esc = trustEscalations(prev.manifest, m);
    return esc.length ? esc.join("; ") : null;
  };
}

function noticeText(name: string, e: PluginTrustLog): string {
  if (e.result === "allowed") return `已自动放行 ${name} v${e.from} → v${e.to}。不想自动放行可以在插件详情里关掉 "始终信任"。`;
  if (e.result === "blocked") return `${name} v${e.to} 没有自动放行: ${e.why}。请到插件市场看过后手动放行。`;
  return `${name} v${e.to} 自动放行失败: ${e.why}`;
}

async function record(core: Core, t: TrustRow, name: string, e: PluginTrustLog): Promise<PluginTrustLog> {
  const { fail: _f, ...rest } = t;
  core.trust.put({ ...rest, seen: e.to });
  core.trust.log(e);
  const input = messageInput({ text: noticeText(name, e) });
  if (typeof input !== "string") await systemNotice(core, input, NOTICE).catch((err) => console.error("自动放行通知失败:", err));
  return e;
}

/** 处理一个信任插件的一个新版本; 暂时的失败返回 null (下一轮再试)。 */
async function trustOne(core: Core, t: TrustRow, prev: AllowRow, to: string): Promise<PluginTrustLog | null> {
  const base = { id: t.id, at: Date.now(), from: prev.meta.version, to };
  try {
    const { row } = await applyAllow(core, t.id, { by: t.by, owner: true }, { auto: true, guard: trustGuard(t) });
    return await record(core, t, row.meta.name, { ...base, to: row.meta.version, result: "allowed" });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (e instanceof ApiFail && e.code === CODE_TRUST_BLOCKED) return record(core, t, prev.meta.name, { ...base, result: "blocked", why });
    if (!(e instanceof ApiFail) || e.status >= 500) {
      console.error(`插件 ${t.id} 自动放行暂时失败:`, e);
      return null;
    }
    const n = t.fail?.v === to ? t.fail.n + 1 : 1;
    if (n < MAX_FAILS) {
      core.trust.put({ ...t, fail: { v: to, n } });
      return null;
    }
    return record(core, t, prev.meta.name, { ...base, result: "failed", why });
  }
}

/**
 * 整源信任 (#203): 把 "来自该私有源的已放行插件" 落成带 via 的信任项, 之后与单独打开的一样走同一套护栏。
 * 单独打开过的 (没有 via) 不动; 源不再是私有源或信任已关的, 由它带上的项删掉; 含大版本跟着源的开关。
 */
export function syncSourceTrust(core: Core): void {
  const srcs = core.trust.sources();
  for (const [sid, st] of srcs) {
    if (!core.market.isPrivate(sid)) {
      core.trust.dropSource(sid);
      continue;
    }
    for (const a of core.kernel.list()) {
      if (a.dev || a.source !== sid) continue;
      const t = core.trust.get(a.id);
      if (t && !t.via) continue;
      if (t && !!t.major === !!st.major) continue;
      const { major: _m, ...rest } = t ?? { id: a.id, by: st.by, at: Date.now() };
      core.trust.put({ ...rest, by: st.by, via: sid, ...(st.major ? { major: true as const } : {}) });
    }
  }
  for (const t of core.trust.list()) if (t.via && (!srcs.has(t.via) || core.kernel.get(t.id)?.meta.source !== t.via)) core.trust.drop(t.id);
}

/**
 * 扫一遍信任项: 按索引缓存 (30 分钟 TTL) 看市场版本, 比白名单新且这个版本没处理过的才走放行流程。
 * only: 只看这一个插件, 并重拉它所在源的索引 (打开信任时用)。白名单里已经没有的信任项顺手删掉。
 */
export async function trustSweep(core: Core, only?: string, via?: string): Promise<PluginTrustLog[]> {
  syncSourceTrust(core);
  const rows = core.trust.list().filter((t) => (!only || t.id === only) && (!via || t.via === via));
  if (!rows.length) return [];
  let index: PluginEntry[];
  try {
    index = await core.market.index(only || via ? "latest" : "cache");
  } catch (e) {
    console.error("自动放行: 市场暂时连不上", e);
    return [];
  }
  const out: PluginTrustLog[] = [];
  for (const t of rows) {
    const prev = core.kernel.get(t.id);
    if (!prev || prev.meta.dev) {
      core.trust.drop(t.id);
      continue;
    }
    const e = index.find((p) => p.id === t.id);
    if (!e || !newerVersion(e.version, prev.meta.version) || t.seen === e.version) continue;
    const r = await trustOne(core, t, prev, e.version);
    if (r) out.push(r);
  }
  return out;
}
