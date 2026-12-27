// 内核点名插件 id 的棘轮 (#1912, 根 AGENTS.md 第 0 节 "内核不点名插件"): server/src 里插件自有目录 (server/src/<后缀>/, server/src/plugins/<后缀>-*) 以外,
// 引用协议插件 id 常量 (export const *PLUGIN* = "hengxin666.*") 的文件只减不增; 每个在棘轮 pluginIds 写一行理由, 新登记要主人放行 (同 registered)
// 口径与尺子 tools/arch-patrol/dup.mjs 的 kernelPluginIdFiles 一致; 去掉注释再数, 不数字符串
const PLUGIN_CONST = /export\s+const\s+(\w*PLUGIN\w*)\s*=\s*"(hengxin666\.[\w-]+)"/g;
const KERNEL = /^server\/src\/.+\.(ts|mts|cts)$/;
const NOT_KERNEL = /(\.(test|check|harness)\.ts$)|(\.d\.ts$)|(^server\/src\/private\/)/;

/** 点名插件 id 常量的内核文件 (排好序); strip(src) 去掉注释与字符串。 */
export function kernelIdFiles(files, read, strip) {
  const consts = files.filter((f) => /^protocol\/src\/.+\.ts$/.test(f)).flatMap((f) => [...read(f).matchAll(PLUGIN_CONST)].map((m) => ({ name: m[1], suffix: m[2].split(".").pop() })));
  if (!consts.length) return [];
  const re = new RegExp(`\\b(?:${consts.map((c) => c.name).join("|")})\\b`);
  const owned = (f) => consts.some(({ suffix: s }) => f.startsWith(`server/src/${s}/`) || f.startsWith(`server/src/plugins/${s}-`));
  return files.filter((f) => KERNEL.test(f) && !NOT_KERNEL.test(f) && !owned(f) && re.test(strip(read(f)))).sort();
}

/** 对照 base 的 pluginIds: 没登记或理由空拦下, 新登记交主人放行, 不再点名的提示删掉。cur.ids 缺 (旧调用方) 时不核。 */
export function compareIds(base, pr, cur, ratchet) {
  const errors = [];
  const review = [];
  const notes = [];
  if (!cur.ids) return { errors, review, notes };
  const reg = pr.pluginIds ?? {};
  for (const f of cur.ids) {
    const why = reg[f];
    if (typeof why !== "string" || !why.trim() || why.includes("\n")) errors.push(`内核文件 ${f} 点名了插件 id 常量: 改成按能力 (协议 L2A_CAPS, server/src/plugins/caps.ts) 或随部署清单取; 确实要认的在 ${ratchet} 的 pluginIds 写 "${f}": "<一行理由>"`);
    else if (base.pluginIds && base.pluginIds[f] !== why) review.push(`新登记点名插件 id 的内核文件 ${f}: ${why}`);
  }
  for (const f of Object.keys(reg)) if (!cur.ids.includes(f)) notes.push(`${f} 已不点名插件 id, 从 pluginIds 删掉`);
  return { errors, review, notes };
}

/** --write: 只留还在点名的条目, 不替没写理由的补。 */
export const rewriteIds = (pr, cur) => Object.fromEntries(Object.entries(pr.pluginIds ?? {}).filter(([f]) => cur.ids?.includes(f)));
