import { DISPATCH_FAIL_KINDS, DISPATCH_FAIL_LABEL, DISPATCH_FAILS_TITLE, DISPATCH_REFUSED_MARK, PATH_DISPATCH_FAILS, dispatchFailTotal, dispatchFailCountText, dispatchRefusedLive, quantDescription, type DispatchFailKind, type DispatchFailRow, type DispatchFails } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { RefreshCw, UserX } from "lucide-react";
import { useEffect, useState } from "react";
import { link } from "../../app/router";
import { api } from "../../core/auth";
import { shortTime } from "../ChatList";
import { QuantText } from "../QuantText";
import { KitBlock, KitChips, KitError, KitLoading, KitOverlay, KitQuiet, KitRow, KitRowGroup, type KitTone } from "../kit";
import { msgOf } from "./errors";

// 派活没接成 (#1294): 打开, 回到前台, 点刷新各读一次 GET /dispatch/fails (一人一类一行, 服务端落定出错时写); 不设定时器
// 切点: 总览这一块 ui.overview.dispatch-fails, 云 Agent 页的名单 ui.cloudagent.dispatch-fails, 插件按 data-point 包住或换掉
export const POINT_FAILS_OVERVIEW = "ui.overview.dispatch-fails";
export const POINT_FAILS_POOL = "ui.cloudagent.dispatch-fails";
const EMPTY = "还没有派活没接成的记录。活没接成时按策略拒接, 工作区没开, 没额度, 超时没回应四类记在这里";
const TONE_OF: Record<DispatchFailKind, KitTone> = { policy_refused: "danger", no_workspace: "danger", no_quota: "warning", no_auth: "warning", timeout: "muted" };
const SAID_MAX = 80;

export function useDispatchFails() {
  const [data, setData] = useState<DispatchFails | null>(null);
  const [fail, setFail] = useState("");
  const load = () =>
    void api<DispatchFails>(PATH_DISPATCH_FAILS).then(
      (d) => (setFail(""), setData(d)),
      (e) => setFail(msgOf(e)),
    );
  useEffect(() => {
    load();
    const back = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  return { data, fail, load };
}

/** 拒接过的账号 id (云 Agent 页账号行标记用)。 */
// #2234: 只标冷却里 (30 分钟内) 的拒接, 过了照常可派
export const refusedAccounts = (d: DispatchFails | null): Map<string, DispatchFailKind> => new Map((d?.rows ?? []).flatMap((r) => (r.accountId && dispatchRefusedLive(r, d!.now) ? [[r.accountId, r.kind] as const] : [])));

/** 原话那条消息: 议题里的进议题, 群里的定位到那条。 */
const hrefOf = (r: DispatchFailRow) => (r.topic ? link("chat", r.room, "topic", String(r.topic)) : link("chat", r.room, String(r.seq)));
const saidOf = (r: DispatchFailRow) => `"${r.said.length > SAID_MAX ? `${r.said.slice(0, SAID_MAX)}…` : r.said}"`;

function FailRow({ r, now }: { r: DispatchFailRow; now: number }) {
  const refused = dispatchRefusedLive(r, now);
  const badges = [{ text: DISPATCH_FAIL_LABEL[r.kind], tone: TONE_OF[r.kind] }, ...(refused ? [{ text: DISPATCH_REFUSED_MARK, tone: "danger" as const }] : [])];
  const where = r.topic ? `议题 #${r.topic}` : "群里";
  return <KitRow title={r.name} sub={`${saidOf(r)} · ${shortTime(r.at)} · ${where}`} value={dispatchFailCountText(r.count)} tone={TONE_OF[r.kind]} badges={badges} href={hrefOf(r)} attrs={{ "data-fail": r.kind, ...(refused ? { "data-refused": "1" } : {}) }} />;
}

/** 四类计数 (筛选标签) + 一人一类一行的名单, 点行跳到最后一次原话。 */
export function DispatchFailsView({ data, fail, load }: ReturnType<typeof useDispatchFails>) {
  const [kind, setKind] = useState<DispatchFailKind | null>(null);
  if (fail && !data) return <KitError title="派活没接成的记录取不到" reason={fail} onRetry={load} />;
  if (!data) return <KitLoading rows={3} />;
  const total = dispatchFailTotal(data);
  const rows = kind ? data.rows.filter((r) => r.kind === kind) : data.rows;
  const options = DISPATCH_FAIL_KINDS.map((k) => ({ value: k, label: DISPATCH_FAIL_LABEL[k], count: data.counts[k] }));
  return (
    <div className="flex flex-col gap-3">
      <KitChips label="近 3 天按原因筛选" options={options} all="全部" allCount={total} value={kind} onChange={setKind} />
      <KitRowGroup empty={data.rows.length ? `「${kind ? DISPATCH_FAIL_LABEL[kind] : ""}」这一类没有记录` : <KitQuiet icon={<UserX />}>{EMPTY}</KitQuiet>}>
        {rows.map((r) => (
          <FailRow key={`${r.gateway}/${r.agentId}/${r.kind}`} r={r} now={data.now} />
        ))}
      </KitRowGroup>
    </div>
  );
}

const refusedCount = (d: DispatchFails | null) => new Set((d?.rows ?? []).filter((r) => dispatchRefusedLive(r, d!.now)).map((r) => `${r.gateway}/${r.agentId}`)).size;

/** 总览一块。 */
export function DispatchFailsBlock() {
  const s = useDispatchFails();
  const n = refusedCount(s.data);
  const total = s.data ? dispatchFailTotal(s.data) : undefined;
  return (
    <div className="contents" data-point={POINT_FAILS_OVERVIEW}>
      <KitBlock
        title={DISPATCH_FAILS_TITLE}
        icon={<UserX />}
        count={total}
        danger={n > 0}
        hint={n || s.data?.quant?.length ? <QuantText lines={[n ? `${n} 人拒接冷却中, 正在重接` : "", ...(s.data?.quant ?? []).map((q) => q.text)]} /> : undefined}
        action={
          <Button size="icon-xs" variant="ghost" aria-label="刷新" onClick={s.load}>
            <RefreshCw />
          </Button>
        }
      >
        <DispatchFailsView {...s} />
      </KitBlock>
    </div>
  );
}

/** 云 Agent 页 (人员池) 顶栏按钮打开的名单, 与账号行标记同一份数据。 */
export function DispatchFailsDialog({ open, onClose, s }: { open: boolean; onClose: () => void; s: ReturnType<typeof useDispatchFails> }) {
  return (
    <KitOverlay open={open} onClose={onClose} title={DISPATCH_FAILS_TITLE} description={quantDescription("活没接成时记的原因, 点一行看最后一次原话", s.data?.quant)} size="lg" testId={POINT_FAILS_POOL}>
      <div className="contents" data-point={POINT_FAILS_POOL}>
        <DispatchFailsView {...s} />
      </div>
    </KitOverlay>
  );
}
