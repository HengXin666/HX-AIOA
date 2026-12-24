import { GITHUB_PLUGIN, type GithubAuthHelp, type GithubQuotaLevel, type GithubQuotaRepo, type GithubQuotaResult, type PluginView, type ViewNode, type ViewRow, type ViewTone } from "@hx-aioa/protocol";
import { ui } from "../plugins/sdk/view";
import type { GithubService } from "./service";

// Actions 额度 (#1361, 原 #766 #780): 原来两端各手写 (Web resources/GhQuota.tsx 的额度条与额度页, 安卓 res/GhQuotaPage.kt), 现在挂 res.detail (GitHub 页整栏宽)
export const QUOTA_VIEW = `${GITHUB_PLUGIN}.quota`;
export const CALL_QUOTA_FRESH = "quota.fresh";
/** 分仓库至多列几行 (服务端最多算 GITHUB_QUOTA_MAX_REPOS 个), 同页三块合计不超过插槽 res.detail 的行数上限。 */
export const QUOTA_ROWS = 12;
const PCT = 100;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const LEVEL_TONE: Record<GithubQuotaLevel, ViewTone> = { ok: "success", warn: "warning", danger: "danger", unknown: "muted" };
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const minText = (n: number | null) => (n === null ? "-" : `${num(n)} 分`);

/** 距每月 1 日 UTC 重置还有多久: "6 天 3 小时"。 */
export function resetIn(at: number, now: number): string {
  const left = Math.max(0, at - now);
  return `${Math.floor(left / DAY_MS)} 天 ${Math.floor((left % DAY_MS) / HOUR_MS)} 小时`;
}

// 授权指引 (#780): 服务端认出令牌种类, 来源与缺的权限, 照着给步骤与直达链接
function authNodes(help: GithubAuthHelp): ViewNode[] {
  const steps = help.steps.map((s, i) => `${i + 1}. ${s}`).join(" ");
  return [ui.banner("warning", steps, { title: help.title }), ...help.links.map((l) => ui.link(l.label, l.url))];
}

function repoRow(r: GithubQuotaRepo, used: number | null): ViewRow {
  const vis = r.private === null ? "" : r.private ? "私有" : "公开 (不计费)";
  const runs = r.error ? "读取失败" : r.runs === null ? "" : `运行 ${r.runs} 次`;
  const share = r.private && used && r.minutes ? `占 ${Math.round((r.minutes / used) * PCT)}%` : "";
  return {
    id: r.repo,
    title: r.repo,
    subtitle: [vis, runs, share].filter(Boolean).join(" · "),
    value: minText(r.minutes),
    ...(r.mine ? {} : { badges: [ui.badge("不计入你的额度", "muted")] }),
    ...(r.sampled ? { facts: [ui.cell("失败", `${r.failed} / ${r.sampled}`, r.failed ? "danger" : "muted"), ui.cell("平均", r.avgMin === null ? "-" : `${num(r.avgMin)} 分`)] } : {}),
    links: [{ label: "在 GitHub 看 Actions", url: `https://github.com/${r.repo}/actions` }],
  };
}

/** 额度结果 → 界面: 本月百分比, 分钟, 剩余, 距重置一排; 授权指引或账单错误; 按天走势; 分仓库排行收进折叠段; 右下刷新。null 是没令牌。 */
export function quotaView(q: GithubQuotaResult | null, now = Date.now()): PluginView {
  if (!q) return ui.view([ui.empty("还没绑定 GitHub 令牌, 在 我的 → GitHub 绑定后才能读额度")]);
  const tone = LEVEL_TONE[q.level];
  const pct = q.used === null || !q.included ? null : (q.used / q.included) * PCT;
  const nodes: ViewNode[] = [
    ui.stats([
      ui.cell(`本月已用 · ${q.month}`, pct === null ? "?" : `${pct.toFixed(1)}%`, tone),
      ui.cell("分钟", `${q.used === null ? "-" : num(q.used)} / ${num(q.included)}`),
      ui.cell("剩余", q.used === null ? "-" : num(Math.max(0, q.included - q.used)), q.level === "danger" ? "danger" : "success"),
      ui.cell("距重置", resetIn(q.resetAt, now), "muted"),
    ]),
  ];
  if (q.auth) nodes.push(...authNodes(q.auth));
  if (q.billingError) nodes.push(ui.banner("warning", `${q.billingError}; 下面只有运行抽样`, { title: "账单暂时读不到" }));
  nodes.push(
    ui.kv([
      ui.cell(`计划 · ${q.login}`, q.plan ?? "free"),
      ui.cell("公开仓库 (不计费)", minText(q.free)),
      ui.cell(`存储 / ${q.includedStorageGb} GB`, q.storageGb === null ? "-" : `${q.storageGb} GB`),
      ui.cell("本月已付", q.paid === null ? "-" : `$${q.paid.toFixed(2)}`, q.paid ? "danger" : "muted"),
      { label: "数据", time: ui.time(q.at, "ago"), hint: "服务端缓存 1 小时" },
    ]),
  );
  if (q.days.length) nodes.push(ui.bars(q.days.map((d) => d.date.slice(5)), [{ label: "计入额度的分钟", values: q.days.map((d) => d.minutes) }]));
  const repos = q.repos.slice(0, QUOTA_ROWS).map((r) => repoRow(r, q.used));
  const sub = "分钟来自账单 (按系统倍率); 失败与平均按最近 100 次运行抽样";
  nodes.push(ui.section(`分仓库 · 本月 ${q.repos.length} 个`, repos.length ? [ui.list(repos)] : [ui.empty("还没有关注仓库, 先选择关注的仓库")], { fold: true, summary: sub }));
  nodes.push(ui.actions([ui.action(CALL_QUOTA_FRESH, "刷新额度", { icon: "refresh-cw" })]));
  return ui.view(nodes);
}

export async function renderQuota(svc: GithubService, uid: string, fresh = false, now = Date.now()): Promise<PluginView> {
  return quotaView(await svc.of(uid).quota(fresh, now), now);
}
