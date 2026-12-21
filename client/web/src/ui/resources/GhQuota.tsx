import { GITHUB_QUOTA_DANGER, GITHUB_QUOTA_WARN, PATH_GITHUB_QUOTA, type GithubAuthHelp, type GithubQuotaLevel, type GithubQuotaRepo, type GithubQuotaResult } from "@hx-aioa/protocol";
import { AreaTrend, Gauge } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ArrowLeft, BarChart3, ChevronRight, ExternalLink, FolderGit2, Gauge as GaugeIcon, KeyRound, RefreshCw } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { link } from "../../app/router";
import { api, ApiError } from "../../core/auth";
import { CHART_FROM_ZERO, EXTERNAL, LOCALE } from "../../core/constants";
import { shortTime } from "../ChatList";
import { KitBlock, KitLoading, KitNotice, KitQuiet, KitStats, KitTable, TONE } from "../kit";

const PCT = 100;
const DAY_MS = 24 * 3600_000;
const HOUR_MS = 3600_000;
const CHART_H = 200;
// 服务端缓存 1 小时; 这里过期 30 分钟后等页面重新可见或得到焦点才再取, 没有定时器
const STALE_MS = 30 * 60_000;
const ME_GITHUB = link("me", "github");
/** 额度是 资源 → GitHub 的子页 (#780): #/res/gh/quota; 仓库名带 "/", 不会撞名。 */
export const GH_QUOTA_SEG = "quota";
const GH_HOME = link("res", "gh");
const QUOTA_HREF = link("res", "gh", GH_QUOTA_SEG);
const BANDS = [
  { to: GITHUB_QUOTA_WARN * PCT, color: TONE.success },
  { to: GITHUB_QUOTA_DANGER * PCT, color: TONE.warning },
  { to: PCT, color: TONE.danger },
];
const num = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const minText = (n: number | null) => (n === null ? "-" : `${num(n)} 分钟`);

type GhQuotaState = { data: GithubQuotaResult | null; error: string | null; status: number; busy: boolean };
let state: GhQuotaState = { data: null, error: null, status: 0, busy: false };
let fetchedAt = 0;
const subs = new Set<() => void>();
const set = (next: Partial<GhQuotaState>) => {
  state = { ...state, ...next };
  subs.forEach((f) => f());
};

/** 取一次; fresh 让服务端跳过 1 小时缓存 (服务端仍限 5 分钟一次)。 */
function loadGhQuota(fresh = false): void {
  if (state.busy) return;
  fetchedAt = Date.now();
  set({ busy: true });
  api<GithubQuotaResult>(fresh ? `${PATH_GITHUB_QUOTA}?fresh=1` : PATH_GITHUB_QUOTA)
    .then((data) => set({ data, error: null, status: 200, busy: false }))
    .catch((e: unknown) => set({ error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : 0, busy: false }));
}

const stale = () => Date.now() - fetchedAt > STALE_MS && !document.hidden;

// 额度条与额度页共用一份, 只在 GitHub 页开着时取
function useGhQuota(): GhQuotaState {
  const s = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
  useEffect(() => {
    const check = () => stale() && loadGhQuota();
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);
  return s;
}

/** 等级 → 颜色; 读不到账单是中性色。 */
const levelColor = (l: GithubQuotaLevel): string => ({ ok: TONE.success, warn: TONE.warning, danger: TONE.danger, unknown: TONE.muted })[l];
const pctOf = (d: GithubQuotaResult) => (d.used === null ? null : (d.used / Math.max(1, d.included)) * PCT);

function resetIn(at: number): string {
  const left = Math.max(0, at - Date.now());
  return `${Math.floor(left / DAY_MS)} 天 ${Math.floor((left % DAY_MS) / HOUR_MS)} 小时`;
}

// GitHub 页顶部的额度条 (切点 ui.res.github.quota, #780): 本月百分比, 用量, 距重置; 读不到账单时写出认出的令牌与缺的权限; 插件没启用 (404) 不显示
export function GhQuotaBrief() {
  const q = useGhQuota();
  const d = q.data;
  if (q.status === 404) return null;
  const pct = d ? pctOf(d) : null;
  return (
    <KitBlock
      title={d ? `Actions 额度 · ${d.month}` : "Actions 额度"}
      icon={<GaugeIcon />}
      danger={d?.level === "danger"}
      action={
        <Button asChild size="xs" variant="ghost">
          <a href={QUOTA_HREF}>
            详情
            <ChevronRight />
          </a>
        </Button>
      }
    >
      {q.error && !d && (q.status === 400 ? <NoToken /> : <p className="text-sm text-destructive">{q.error}</p>)}
      {!d && !q.error && <KitLoading height={56} />}
      {d &&
        (d.used === null ? (
          <p className="text-sm text-warning">{d.auth ? `${d.auth.title}, 点 详情 看怎么授权` : (d.billingError ?? "读不到账单")}</p>
        ) : (
          <KitStats
            items={[
              { label: "本月已用", value: <span style={{ color: levelColor(d.level) }}>{`${Math.round(pct ?? 0)}%`}</span> },
              { label: "分钟", value: `${num(d.used)} / ${num(d.included)}` },
              { label: "距重置", value: resetIn(d.resetAt), tone: "muted" },
            ]}
          />
        ))}
    </KitBlock>
  );
}

// GitHub 额度页 (#766, 对照安卓 GhQuotaPage): 本月全局仪表与数字, 授权指引, 按天走势, 分仓库排行; 返回回 GitHub
export function GhQuotaPage() {
  const q = useGhQuota();
  const d = q.data;
  return (
    <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
      <header className="flex items-center gap-2">
        <Button asChild size="icon-sm" variant="ghost" aria-label="返回">
          <a href={GH_HOME}>
            <ArrowLeft />
          </a>
        </Button>
        <h3 className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">GitHub 额度</h3>
      </header>
      {q.error && !d && (q.status === 400 ? <NoToken /> : <p className="text-sm text-destructive">{q.error}</p>)}
      {!d && !q.error && <KitLoading height={240} />}
      {d && (
        <>
          {d.auth && <AuthHelp help={d.auth} />}
          {d.billingError && <KitNotice tone="warning" title="账单暂时读不到">{d.billingError}; 下面只有运行抽样。</KitNotice>}
          <Overview d={d} busy={q.busy} />
          <Days d={d} />
          <Repos d={d} />
        </>
      )}
    </div>
  );
}

function NoToken() {
  return (
    <KitQuiet icon={<KeyRound />} action={<Button asChild size="sm" variant="secondary"><a href={ME_GITHUB}>去绑定</a></Button>}>
      还没绑定 GitHub 令牌, 在 我的 → GitHub 绑定后才能读额度
    </KitQuiet>
  );
}

// 授权指引 (#780): 服务端认出令牌种类, 来源与缺的权限, 这里照着画步骤与直达链接
function AuthHelp({ help }: { help: GithubAuthHelp }) {
  return (
    <KitNotice
      tone="warning"
      icon={<KeyRound />}
      title={help.title}
      action={<Button asChild size="sm" variant="secondary"><a href={ME_GITHUB}>去 我的 → GitHub</a></Button>}
    >
      <ol className="list-decimal space-y-1 pl-4">
        {help.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <span className="mt-2 flex flex-wrap gap-2">
        {help.links.map((l) => (
          <Button key={l.url} asChild size="xs" variant="outline">
            <a href={l.url} {...EXTERNAL}>
              <ExternalLink />
              {l.label}
            </a>
          </Button>
        ))}
      </span>
    </KitNotice>
  );
}

function Overview({ d, busy }: { d: GithubQuotaResult; busy: boolean }) {
  const color = levelColor(d.level);
  const pct = pctOf(d);
  return (
    <KitBlock
      title={`本月 Actions 分钟 · ${d.month}`}
      icon={<GaugeIcon />}
      danger={d.level === "danger"}
      hint={`数据 ${shortTime(d.at)} · 服务端缓存 1 小时`}
      action={
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => loadGhQuota(true)}>
          <RefreshCw className={busy ? "animate-spin" : undefined} />
          刷新
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-8">
        <Gauge value={pct === null ? 0 : Math.min(PCT, pct)} max={PCT} bands={BANDS} format={() => (pct === null ? "?" : `${pct.toFixed(1)}%`)} size={180} className="shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <p className="text-2xl font-semibold tabular-nums" style={{ color }}>
            {d.used === null ? "-" : num(d.used)} <span className="text-base font-normal text-muted-foreground">/ {num(d.included)} 分钟</span>
          </p>
          <KitStats
            items={[
              { label: "剩余", value: d.used === null ? "-" : num(Math.max(0, d.included - d.used)), tone: d.level === "danger" ? "danger" : "success" },
              { label: "距重置 (每月 1 日 UTC)", value: resetIn(d.resetAt), tone: "primary" },
              { label: `计划 · ${d.login}`, value: d.plan ?? "free", tone: "muted" },
              { label: "公开仓库 (不计费)", value: minText(d.free), tone: "muted" },
              { label: `存储 / ${d.includedStorageGb} GB`, value: d.storageGb === null ? "-" : `${d.storageGb} GB`, tone: "muted" },
              { label: "本月已付", value: d.paid === null ? "-" : `$${d.paid.toFixed(2)}`, tone: d.paid ? "danger" : "muted" },
            ]}
          />
        </div>
      </div>
    </KitBlock>
  );
}

function Days({ d }: { d: GithubQuotaResult }) {
  return (
    <KitBlock title="按天 · 计入额度的分钟" icon={<BarChart3 />}>
      {d.days.length ? (
        <AreaTrend data={d.days.map((x) => ({ label: x.date.slice(5), minutes: x.minutes }))} x="label" series={[{ key: "minutes", label: "分钟", color: levelColor(d.level) }]} domain={CHART_FROM_ZERO} height={CHART_H} />
      ) : (
        <div className="flex" style={{ height: CHART_H }}>
          <KitQuiet icon={<BarChart3 />}>{d.used === null ? "读到账单后才有按天分钟" : "本月还没有计入额度的分钟"}</KitQuiet>
        </div>
      )}
    </KitBlock>
  );
}

// 占比只算计入额度的分钟; 公开仓库不计费
function share(r: GithubQuotaRepo, total: number | null) {
  if (r.private === false || !total) return <span className="flex justify-end text-muted-foreground">{r.private === false ? "不计费" : "-"}</span>;
  const f = r.minutes && total ? r.minutes / total : 0;
  return (
    <span className="flex items-center justify-end gap-2">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full" style={{ width: `${f * PCT}%`, background: TONE.primary }} />
      </span>
      {Math.round(f * PCT)}%
    </span>
  );
}

function Repos({ d }: { d: GithubQuotaResult }) {
  return (
    <KitBlock title="分仓库 · 本月" icon={<FolderGit2 />} count={d.repos.length} hint="分钟来自账单 (按系统倍率); 次数准, 失败与平均时长按最近 100 次运行抽样">
      {d.repos.length ? (
        <KitTable
          cols={["仓库", "可见性", "分钟", "占额度", "运行", "失败", "平均"]}
          rows={d.repos.map((r) => [
            <span key="n" className="flex items-center gap-2">
              <a className="truncate hover:text-primary" href={`https://github.com/${r.repo}/actions`} target="_blank" rel="noopener noreferrer">
                {r.repo}
              </a>
              {!r.mine && <Badge variant="outline">不计入你的额度</Badge>}
            </span>,
            r.private === null ? "-" : r.private ? "私有" : "公开",
            r.minutes === null ? "-" : num(r.minutes),
            share(r, d.used),
            r.error ? <span title={r.error}>读取失败</span> : r.runs === null ? "-" : num(r.runs),
            r.sampled ? `${r.failed} / ${r.sampled}` : "-",
            r.avgMin === null ? "-" : `${num(r.avgMin)} 分`,
          ])}
        />
      ) : (
        <KitQuiet icon={<FolderGit2 />}>还没有关注仓库, 在 GitHub 分栏选择仓库</KitQuiet>
      )}
    </KitBlock>
  );
}

