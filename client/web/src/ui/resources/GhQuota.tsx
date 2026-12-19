import { GITHUB_QUOTA_DANGER, GITHUB_QUOTA_WARN, type GithubQuotaRepo, type GithubQuotaResult } from "@hx-aioa/protocol";
import { AreaTrend, Gauge } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { BarChart3, FolderGit2, Gauge as GaugeIcon, KeyRound, RefreshCw } from "lucide-react";
import { link } from "../../app/router";
import { LOCALE } from "../../core/constants";
import { shortTime } from "../ChatList";
import { KitBlock, KitLoading, KitNotice, KitQuiet, KitStats, KitTable, TONE } from "../kit";
import { levelColor, loadGhQuota, useGhQuota } from "../shell/GhQuotaNav";

const PCT = 100;
const DAY_MS = 24 * 3600_000;
const HOUR_MS = 3600_000;
const CHART_H = 200;
const ME_GITHUB = link("me", "github");
const BANDS = [
  { to: GITHUB_QUOTA_WARN * PCT, color: TONE.success },
  { to: GITHUB_QUOTA_DANGER * PCT, color: TONE.warning },
  { to: PCT, color: TONE.danger },
];
const num = (n: number) => n.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const minText = (n: number | null) => (n === null ? "-" : `${num(n)} 分钟`);

function resetIn(at: number): string {
  const left = Math.max(0, at - Date.now());
  return `${Math.floor(left / DAY_MS)} 天 ${Math.floor((left % DAY_MS) / HOUR_MS)} 小时`;
}

// GitHub 额度页 (#766, 对照安卓 GhQuotaPage): 本月全局仪表与数字, 缺权限说明, 按天走势, 分仓库排行
export function GhQuotaPage() {
  const q = useGhQuota();
  const d = q.data;
  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
        {q.error && !d && (q.status === 400 ? <NoToken /> : <p className="text-sm text-destructive">{q.error}</p>)}
        {!d && !q.error && <KitLoading height={240} />}
        {d && (
          <>
            {d.needScope && <NeedScope scope={d.needScope} />}
            {d.billingError && <KitNotice tone="warning" title="账单暂时读不到">{d.billingError}, 下面只有运行抽样。</KitNotice>}
            <Overview d={d} busy={q.busy} />
            <Days d={d} />
            <Repos d={d} />
          </>
        )}
      </div>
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

function NeedScope({ scope }: { scope: string }) {
  return (
    <KitNotice tone="warning" icon={<KeyRound />} title={`令牌缺 ${scope} 权限, 读不到账单分钟`} action={<Button asChild size="sm" variant="secondary"><a href={ME_GITHUB}>重新绑定</a></Button>}>
      经典令牌勾上 user; 细粒度令牌在 账号权限 给 Plan 只读。补上之前全局分钟与分仓库分钟显示 -, 运行次数与时长照常。
    </KitNotice>
  );
}

function Overview({ d, busy }: { d: GithubQuotaResult; busy: boolean }) {
  const color = levelColor(d.level);
  const pct = d.used === null ? null : (d.used / Math.max(1, d.included)) * PCT;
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
        <AreaTrend data={d.days.map((x) => ({ label: x.date.slice(5), minutes: x.minutes }))} x="label" series={[{ key: "minutes", label: "分钟", color: levelColor(d.level) }]} height={CHART_H} />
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

