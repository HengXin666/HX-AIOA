import type { CloudMessage, CloudMessagePage } from "@hx-aioa/protocol";
import { useEffect, useRef, useState } from "react";
import { Button } from "@hx/ui/ui/button";
import * as ca from "../../core/cloud-agent";
import { KitCopy, KitError, KitLoading, KitNotice, KitOverlay, KitQuiet, KitSegment, KitText } from "../kit";
import { CA_HISTORY } from "./constants";
import { msgOf } from "./errors";

// 原始记录抽屉 (#2120 三, 切点 ui.cloudagent.convo.raw): 并排看网关原文与解析后, 对话页不画的条目也列出。
// 只读; 往上翻复用上游游标 nextBefore。服务端不给 raw (旧版) 时只出 解析后
type Side = "raw" | "parsed";
type Row = { msg: CloudMessage; raw?: unknown };
type Log = { rows: Row[]; next: string | null; more: boolean; hasRaw: boolean };

const SIDES = [
  { value: "raw", label: "网关原文" },
  { value: "parsed", label: "解析后" },
] as const;

/** 对话页不画的: 没正文, 没块, 没附件 */
export const hiddenInConvo = (m: CloudMessage): boolean => !m.text.trim() && !m.blocks.length && !m.media?.length;

/** 一页接到已有的前面 (更早的页), 按 id 去重 */
export function joinPage(log: Log | null, page: CloudMessagePage, older: boolean): Log {
  const rows = page.messages.map((msg, i) => ({ msg, ...(page.raw ? { raw: page.raw[i] } : {}) }));
  const have = new Set((older ? (log?.rows ?? []) : []).map((r) => r.msg.id));
  const fresh = rows.filter((r) => !have.has(r.msg.id));
  return {
    rows: older && log ? [...fresh, ...log.rows] : rows,
    next: page.nextBefore ?? null,
    more: Boolean(page.hasMore),
    hasRaw: Array.isArray(page.raw),
  };
}

const json = (v: unknown) => JSON.stringify(v, null, 2);
const when = (t: number) => new Date(t).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function RawLog({ open, target, onClose }: { open: boolean; target: ca.ChatTarget; onClose: () => void }) {
  const [log, setLog] = useState<Log | null>(null);
  const [fail, setFail] = useState("");
  const [side, setSide] = useState<Side>("raw");
  const [busy, setBusy] = useState(false);
  const key = `${target.gateway}|${target.accountId}|${target.projectId}`;
  const keyRef = useRef(key);
  keyRef.current = key;

  const load = (before?: string) => {
    const at = key;
    setBusy(true);
    return ca
      .caRawPage(target, CA_HISTORY, before)
      .then(
        (page) => {
          if (keyRef.current !== at) return;
          setFail("");
          setLog((cur) => joinPage(cur, page, Boolean(before)));
        },
        (e) => keyRef.current === at && setFail(msgOf(e)),
      )
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    if (!open || !target.projectId) return;
    setLog(null);
    setFail("");
    void load();
  }, [open, key]);

  const showRaw = side === "raw" && Boolean(log?.hasRaw);
  const valueOf = (r: Row) => (showRaw ? r.raw : r.msg);
  const all = () => json((log?.rows ?? []).map(valueOf));

  return (
    <KitOverlay open={open} onClose={onClose} kind="drawer" size="lg" title="原始记录" testId="ca-raw">
      <div className="flex items-center justify-between gap-2">
        <KitSegment label="看哪份" options={SIDES} value={log && !log.hasRaw ? "parsed" : side} onChange={setSide} />
        <KitCopy value={all} label="复制全部 JSON" variant="outline" disabled={!log?.rows.length} />
      </div>
      {log && !log.hasRaw && <KitNotice tone="muted">这台服务端还不给网关原文, 只能看解析后的</KitNotice>}
      {fail && !log ? (
        <KitError reason={fail} onRetry={() => void load()} />
      ) : !log ? (
        <KitLoading rows={4} />
      ) : !log.rows.length ? (
        <KitQuiet>这段对话还没有消息</KitQuiet>
      ) : (
        <>
          {log.more && log.next && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load(log.next!)}>
              加载更早
            </Button>
          )}
          {log.rows.map((r) => (
            <div key={r.msg.id} className="flex flex-col gap-1">
              <KitText size="s" tone="muted">
                {`${when(r.msg.createdAt)} · ${r.msg.role} · ${r.msg.id}${hiddenInConvo(r.msg) ? " · (对话页不画)" : ""}`}
              </KitText>
              <KitCopy field multiline mono maxHeight={240} value={json(valueOf(r))} />
            </div>
          ))}
        </>
      )}
    </KitOverlay>
  );
}
