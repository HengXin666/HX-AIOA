import { type GithubQuotaLevel, type GithubQuotaResult, PATH_GITHUB_QUOTA } from "@hx-aioa/protocol";
import { SidebarMenuButton, SidebarMenuItem } from "@hx/ui/ui/sidebar";
import { Gauge } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { link, useLoc } from "../../app/router";
import { api, ApiError } from "../../core/auth";
import { tint, TONE } from "../kit";

// GitHub Actions 额度 (#766): 侧栏与额度页共用一份; 服务端缓存 1 小时, 这里过期 30 分钟后等页面重新可见或得到焦点才再取, 没有定时器
const STALE_MS = 30 * 60_000;
const PCT = 100;
export const GH_QUOTA_TITLE = "GitHub 额度";
export const GH_QUOTA_TAB = "ghq";

export type GhQuotaState = { data: GithubQuotaResult | null; error: string | null; status: number; busy: boolean };
let state: GhQuotaState = { data: null, error: null, status: 0, busy: false };
let fetchedAt = 0;
const subs = new Set<() => void>();
const set = (next: Partial<GhQuotaState>) => {
  state = { ...state, ...next };
  subs.forEach((f) => f());
};

/** 取一次; fresh 让服务端跳过 1 小时缓存 (服务端仍限 5 分钟一次)。 */
export function loadGhQuota(fresh = false): void {
  if (state.busy) return;
  fetchedAt = Date.now();
  set({ busy: true });
  api<GithubQuotaResult>(fresh ? `${PATH_GITHUB_QUOTA}?fresh=1` : PATH_GITHUB_QUOTA)
    .then((data) => set({ data, error: null, status: 200, busy: false }))
    .catch((e: unknown) => set({ error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : 0, busy: false }));
}

const stale = () => Date.now() - fetchedAt > STALE_MS && !document.hidden;

export function useGhQuota(): GhQuotaState {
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
export const levelColor = (l: GithubQuotaLevel): string => ({ ok: TONE.success, warn: TONE.warning, danger: TONE.danger, unknown: TONE.muted })[l];

/** 侧栏一行的读数: 百分比, 没有账单时 "?" (缺权限) 或 "-"。 */
export function quotaBadge(q: GithubQuotaResult | null): { text: string; tip: string } {
  if (!q) return { text: "", tip: GH_QUOTA_TITLE };
  if (q.used === null) return { text: "?", tip: q.needScope ? `${GH_QUOTA_TITLE}: 令牌缺 ${q.needScope} 权限, 读不到账单` : `${GH_QUOTA_TITLE}: ${q.billingError ?? "读不到账单"}` };
  const pct = Math.round((q.used / Math.max(1, q.included)) * PCT);
  return { text: `${pct}%`, tip: `${GH_QUOTA_TITLE}: 本月 ${Math.round(q.used).toLocaleString()} / ${q.included.toLocaleString()} 分钟` };
}

// 工作台第一层 (切点 ui.shell.nav.ghquota): 图标与百分比按等级上色, 收成图标栏时只留图标与色点; 插件没启用 (404) 不显示
export function GhQuotaItem() {
  const q = useGhQuota();
  const loc = useLoc();
  if (q.status === 404) return null;
  const b = quotaBadge(q.data);
  const color = q.data ? levelColor(q.data.level) : TONE.muted;
  const hot = q.data?.level === "warn" || q.data?.level === "danger";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={b.tip} isActive={loc.area === "res" && loc.path[0] === GH_QUOTA_TAB}>
        <a href={link("res", GH_QUOTA_TAB)} title={b.tip} data-ghquota={q.data?.level ?? "loading"}>
          <Gauge style={hot ? { color } : undefined} />
          <span>{GH_QUOTA_TITLE}</span>
          {b.text && (
            <span
              className="ml-auto rounded-full px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums group-data-[collapsible=icon]:hidden"
              style={{ color, background: tint(color) }}
            >
              {b.text}
            </span>
          )}
        </a>
      </SidebarMenuButton>
      {b.text && <span aria-hidden className="pointer-events-none absolute top-0.5 right-0.5 hidden size-2 rounded-full group-data-[collapsible=icon]:block" style={{ background: color }} />}
    </SidebarMenuItem>
  );
}
