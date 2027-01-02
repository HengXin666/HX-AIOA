import { DISPATCH_PAUSE_GROUP, DISPATCH_PAUSE_HINT, DISPATCH_PAUSE_LABEL, DISPATCH_PAUSED_NOTE, DISPATCH_PAUSED_TITLE, DISPATCH_RESUME_LABEL, POINT_DISPATCH_PAUSE_ROW, POINT_DISPATCH_PAUSED } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Switch } from "@hx/ui/ui/switch";
import { CirclePause } from "lucide-react";
import { useState } from "react";
import { useUser } from "../../app/hooks";
import { dispatchPause, useDispatchPaused } from "../../core/dispatch-pause";
import { KitBlock, KitNotice, KitRow, KitRowGroup, kitToast } from "../kit";

// 全局急停的两端开关与总览提示条 (#2491, 对标 Slack 暂停所有应用 / 飞书全员禁言): 只给主人; 文案取协议同一组常量, 与安卓逐字一致
// 切点: 外接令牌页的开关 ui.settings.dispatch-pause, 总览顶部的提示条 ui.overview.dispatch-paused, 插件按 data-point 包住或换掉

function useToggle() {
  const paused = useDispatchPaused();
  const [busy, setBusy] = useState(false);
  const set = (on: boolean) => {
    setBusy(true);
    void dispatchPause
      .set(on)
      .catch((e: unknown) => kitToast.error(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return { paused, busy, set };
}

/** 外接令牌页最上面一组: 暂停所有派活 (主人才画)。 */
export function DispatchPauseBlock() {
  const owner = useUser()?.role === "owner";
  const { paused, busy, set } = useToggle();
  if (!owner) return null;
  return (
    <div className="contents" data-point={POINT_DISPATCH_PAUSE_ROW}>
      <KitBlock title={DISPATCH_PAUSE_GROUP} icon={<CirclePause />}>
        <KitRowGroup empty={false}>
          <KitRow
            title={DISPATCH_PAUSE_LABEL}
            sub={DISPATCH_PAUSE_HINT}
            attrs={{ "data-dispatch-pause": paused ? "on" : "off" }}
            actions={<Switch checked={paused} disabled={busy} aria-label={DISPATCH_PAUSE_LABEL} onCheckedChange={set} />}
          />
        </KitRowGroup>
      </KitBlock>
    </div>
  );
}

/** 总览顶部: 暂停着时常驻一条提示, 右侧恢复; 没暂停或不是主人不画。 */
export function DispatchPausedNotice() {
  const owner = useUser()?.role === "owner";
  const { paused, busy, set } = useToggle();
  if (!owner || !paused) return null;
  return (
    <div data-point={POINT_DISPATCH_PAUSED} data-dispatch-paused="">
      <KitNotice
        tone="warning"
        icon={<CirclePause />}
        title={DISPATCH_PAUSED_TITLE}
        action={
          <Button size="sm" variant="outline" disabled={busy} onClick={() => set(false)}>
            {DISPATCH_RESUME_LABEL}
          </Button>
        }
      >
        {DISPATCH_PAUSED_NOTE}
      </KitNotice>
    </div>
  );
}
