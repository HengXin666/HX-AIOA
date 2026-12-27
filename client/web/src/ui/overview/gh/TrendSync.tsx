import {
  githubSyncTime,
  githubTrendSync,
  githubTrendSyncLabel,
  GITHUB_TREND_PART_LABEL,
  PATH_GITHUB_SYNC,
  type GithubSyncResult,
  type GithubTrendPart,
  type GithubTrendResult,
  type GithubTrendSync,
  type GithubTrendSyncState,
} from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { useState } from "react";
import { link } from "../../../app/router";
import { NavLink } from "../../../app/nav-link";
import { api } from "../../../core/auth";
import { KIT_BADGE, KIT_TEXT, KitNotice, kitToast, type KitTone } from "../../kit";

// 走势卡的同步状态 (#2074, 图例 979b39e7-web): 右上角一枚胶囊 + 落后 / 部分失败时卡顶一行提示;
// 状态与文案只调协议 githubTrendSync / githubTrendSyncLabel (切点 github.trend.sync 的 core:), 端里不另算阈值
const JSON_HEAD = { "Content-Type": "application/json" };
const SYNC_NOW = "立即同步";
const RETRY = "重试";
const SYNCING = "同步中";
const TONE_OF: Record<GithubTrendSyncState, KitTone> = { ok: "success", stale: "warning", partial: "danger", none: "muted" };
const TEXT_OF: Record<GithubTrendSyncState, KitTone> = { ok: "default", stale: "warning", partial: "danger", none: "muted" };

/** 浏览器本地时间的 "MM-DD HH:mm"; 时区按那一刻算 (跨夏令时也对)。 */
export const localSyncTime = (ts: number): string => githubSyncTime(ts, -new Date(ts).getTimezoneOffset());

/** 走势的同步状态; 没数据时为 null。 */
export function trendSyncOf(data: GithubTrendResult | null): GithubTrendSync | null {
  return data ? githubTrendSync(data, Date.now()) : null;
}

/** 这些部分里有没拿到的。 */
export const anyFailed = (s: GithubTrendSync | null, parts: readonly GithubTrendPart[]): boolean =>
  Boolean(s && parts.some((p) => s.failed.includes(p)));

/** 右上角: 同步于 / 停在 · 落后 / 同步失败 · 上次成功。 */
export function TrendSyncBadge({ sync }: { sync: GithubTrendSync }) {
  return (
    <Badge variant="outline" dot={KIT_BADGE[TONE_OF[sync.state]]} className={`shrink-0 whitespace-nowrap tabular-nums ${KIT_TEXT[TEXT_OF[sync.state]]}`}>
      {githubTrendSyncLabel(sync, localSyncTime)}
    </Badge>
  );
}

/** 卡顶一行: 落后给 立即同步; 部分失败逐项写 GitHub 原话, 给 重试 与 去授权; 新鲜时不占行。 */
export function TrendSyncNotice({ sync, data, onSynced }: { sync: GithubTrendSync; data: GithubTrendResult; onSynced: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api<GithubSyncResult>(PATH_GITHUB_SYNC, { method: "POST", body: "{}", headers: JSON_HEAD });
      if (r.ok) kitToast.success("已同步");
      else kitToast.error(`同步失败: ${r.error ?? ""}`, { retry: () => void run() });
      onSynced();
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e), { retry: () => void run() });
    } finally {
      setBusy(false);
    }
  };
  if (sync.state === "stale") {
    const at = sync.at ? localSyncTime(sync.at) : "";
    return (
      <KitNotice
        tone="warning"
        action={
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run()}>
            {busy ? SYNCING : SYNC_NOW}
          </Button>
        }
      >
        走势没跟上: 实时源这次没连上, 下面是 {at} 的快照, 之后的格子可能是空的。
      </KitNotice>
    );
  }
  if (sync.state !== "partial") return null;
  const errs = data.errors ?? [];
  return (
    <KitNotice
      tone="danger"
      action={
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run()}>
            {busy ? SYNCING : RETRY}
          </Button>
          <Button size="sm" variant="outline" asChild>
            <NavLink href={link("me", "github")}>去授权</NavLink>
          </Button>
        </div>
      }
    >
      {errs.map((e) => `${GITHUB_TREND_PART_LABEL[e.part]}没拿到: GitHub 回 "${e.message}"`).join("; ")}。其余照常更新, 没拿到的线先隐藏。
    </KitNotice>
  );
}
