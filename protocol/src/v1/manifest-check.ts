import { CLIENT_ANY, CLIENT_CAPS, CLIENT_KINDS, type ClientCaps, type ClientKind } from "./client-caps";
import { parseManifest, type PluginManifest } from "./plugin";
import { buildFloor, clientsOf, kindsOf, missingCaps, needLabel, uiNeeds } from "./plugin-clients";
import { L2A_TENANCY, isL2a } from "./plugin-l2a";
import { entryDupError } from "./plugin-page-dedupe";
import { PLUGIN_CATEGORIES } from "./plugin-show";
import { THEME_POINT } from "./plugin-v2";
import { HX_THEME_VERSION, THEMES_POINT } from "./plugin-theme";
import { THEME_LEGACY, deprecatedThemeNames } from "./theme";
import { ERR_TENANCY, TENANCY_FIELD, sameTenancy, tenancyError, tenancyLabel } from "./plugin-tenancy";

// 一份清单的完整校验 (#156): 市场 CI (tools/check-plugins.ts) 与服务端拉市场源 (官方, 第三方, 私有, #118) 共用这一个入口
// released: 某端某构建号是否真实发布过; 返回 undefined 表示查不到 (离线), 退回能力表的 known 判断并给警告
export type Released = (kind: ClientKind, build: number) => boolean | undefined;
export type ManifestCheckOptions = {
  // 新增或升版本的插件: 必须写 clients 与每个端的 engines.<端>
  strict?: boolean;
  // 不管升没升版本都按严格规则查端声明与 tenancy: 官方源与主人私有源的 CI 用 (#198)
  all?: boolean;
  // 不给就不查构建号是否发布过 (服务端拉源时不查, 免得部署的能力表比客户端旧时误拒)
  released?: Released;
};
export type ManifestCheck = { manifest?: PluginManifest; errors: string[]; warns: string[] };

/** 校验清单格式, 端声明, 能力表与构建号; 有 errors 就不能进市场。 */
export function checkManifest(raw: unknown, opts: ManifestCheckOptions = {}): ManifestCheck {
  const m = parseManifest(raw);
  if (typeof m === "string") return { errors: [m], warns: [] };
  const errors: string[] = [];
  const warns: string[] = [];
  const strict = opts.strict || opts.all;
  tenancyCheck(m, strict, errors, warns);
  // #218: 同一个界面只占一个入口; 市场 CI 与服务端拉任何源都拦
  const dup = entryDupError(m);
  if (dup) errors.push(dup);
  // 受控分类 (#203): 新增或升版本的插件必须写, 市场筛选靠它
  if (!m.category) (strict ? errors : warns).push(`没写 category (1 到 2 个: ${PLUGIN_CATEGORIES.join(", ")})`);
  // 主题契约 1.1 (#499): 1.0 的旧名照常认, 提示改写成语义令牌名
  // 主题插件 hxTheme 1: core.theme.base 保留一个版本, 提示改写成 themes (docs/design/plugin-theme.md)
  if (m.contributes?.[THEME_POINT]?.length) warns.push(`${THEME_POINT} 下个版本废弃, 改写成 contributes.${THEMES_POINT} (主题文件 hxTheme ${HX_THEME_VERSION})`);
  for (const c of m.contributes?.[THEME_POINT] ?? []) {
    for (const k of new Set([c.light, c.dark].flatMap(deprecatedThemeNames))) warns.push(`${THEME_POINT} ${c.id}: ${k} 是主题契约 1.0 的旧名, 下个版本废弃, 改写 ${THEME_LEGACY[k as keyof typeof THEME_LEGACY].join(" / ")}`);
  }
  if (strict && m.clients === undefined) errors.push(`新增或升版本的插件必须写 clients (${CLIENT_KINDS.join(" / ")}, 没有界面写 ["${CLIENT_ANY}"])`);
  if (clientsOf(m).includes(CLIENT_ANY)) {
    const ui = new Set(CLIENT_KINDS.flatMap((k) => uiNeeds(m, k).map(needLabel)));
    if (ui.size) errors.push(`clients 写了 "${CLIENT_ANY}" 但有界面贡献: ${[...ui].join(", ")}`);
  }
  for (const k of CLIENT_KINDS) {
    if (kindsOf(m).includes(k)) continue;
    if (m.engines?.[k] !== undefined) warns.push(`写了 engines.${k} 但 clients 里没有 ${k}`);
    if (m.builtWith?.[k] !== undefined) warns.push(`写了 builtWith.${k} 但 clients 里没有 ${k}`);
  }
  for (const k of kindsOf(m)) {
    const range = m.engines?.[k];
    if (!range) {
      (strict ? errors : warns).push(`声明了 ${k} 但没写 engines.${k} (最低构建号)`);
      continue;
    }
    const floor = buildFloor(range);
    if (floor < 1) {
      errors.push(`engines.${k} 要写下界, 如 ">=${CLIENT_CAPS[k].known}"`);
      continue;
    }
    // 这端还没接上的扩展点 (能力表没登记, 或登记的构建号还没发布, 即大于 known, 如安卓 A1 的 themes) 没有可写的下界: 只提示, 市场按缺能力显示; 发布后照常拦
    const miss = missingCaps(m, k, floor);
    const caps = CLIENT_CAPS[k];
    const unshippedPoint = (name: string) => {
      const since = caps.points[name as keyof ClientCaps["points"]];
      return since === undefined || since > caps.known;
    };
    const unshipped = miss.filter((n) => n.kind === "point" && unshippedPoint(n.name) && caps.native[m.id] === undefined);
    const lacking = miss.filter((n) => !unshipped.includes(n));
    if (lacking.length) errors.push(`${k} 构建号 ${floor} 不支持: ${lacking.map(needLabel).join(", ")}`);
    if (unshipped.length) warns.push(`${k} 还没接上: ${unshipped.map(needLabel).join(", ")} (市场按缺能力显示; 端在能力表登记构建号后, engines.${k} 要升到它)`);
    const built = m.builtWith?.[k];
    if (built !== undefined && built < floor) warns.push(`builtWith.${k} = ${built} 低于最低构建号 ${floor}`);
    if (built === undefined && strict) warns.push(`建议写 builtWith.${k} (开发验证时用的构建号)`);
    if (!opts.released) continue;
    const ok = opts.released(k, floor);
    if (ok === false) errors.push(`engines.${k} 的最低构建号 ${floor} 没有发布过`);
    else if (ok === undefined && floor > CLIENT_CAPS[k].known) errors.push(`engines.${k} 的最低构建号 ${floor} 超过能力表已知的最大构建号 ${CLIENT_CAPS[k].known}, 不能写未来版本`);
    else if (ok === undefined) warns.push(`查不到 ${k} 的发布记录 (离线), 只按能力表已知最大构建号 ${CLIENT_CAPS[k].known} 检查了 ${floor}`);
  }
  return { manifest: m, errors, warns };
}

// tenancy 必填 (严格时), 只能是按账号独享 (#200), 且与部署里服务端插件代码的实际范围一致 (#198)
function tenancyCheck(m: PluginManifest, strict: boolean | undefined, errors: string[], warns: string[]): void {
  const t = m.tenancy;
  if (!t) {
    (strict ? errors : warns).push(`没写 ${TENANCY_FIELD}. ${ERR_TENANCY}`);
    return;
  }
  const bad = tenancyError({ [TENANCY_FIELD]: t });
  if (bad) {
    errors.push(bad);
    return;
  }
  if (!isL2a(m.id)) return;
  const code = L2A_TENANCY[m.id];
  if (!sameTenancy(t, code)) errors.push(`${TENANCY_FIELD} 写的是 "${tenancyLabel(t)}", 服务端代码是 "${tenancyLabel(code)}" (见 protocol L2A_TENANCY)`);
}

const CELL = { ok: "支持", missing: "缺能力", none: "不支持", undeclared: "未写构建号" } as const;

/** 插件 × 端矩阵的一格: 支持 (≥N) / 缺能力 / 不支持 / 未写构建号。 */
export function matrixCell(m: PluginManifest, k: ClientKind): string {
  if (clientsOf(m).includes(CLIENT_ANY)) return `${CELL.ok} (无界面)`;
  if (!kindsOf(m).includes(k)) return CELL.none;
  const range = m.engines?.[k];
  if (!range) return CELL.undeclared;
  const floor = buildFloor(range);
  return missingCaps(m, k, floor).length ? CELL.missing : `${CELL.ok} (≥${floor})`;
}
