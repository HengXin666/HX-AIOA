import { PATH_CHAT_MESSAGES, QUERY_BEFORE, QUERY_LIMIT, ctxFromEnvelope, type CtxFilter, type CtxMsg, type Envelope } from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Eye } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api, fill } from "../../../core/auth";
import { chats, titleOf } from "../../../core/chats";
import { LOCALE } from "../../../core/constants";
import { KitLoading, KitQuiet, KitRow, KitRowGroup, type KitBadge } from "../../kit";
import { errText } from "../parts";
import { previewRows, roomTitle, type PreviewRow } from "./ctx-model";

const PREVIEW_COUNT = 30;
const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12: false };
const bodyOf = (m: CtxMsg) => [m.text, m.attach ? `[${m.attach.type}] ${m.attach.summary}` : "", m.bundle ? `[合并转发 ${m.bundle.count} 条]` : ""].filter(Boolean).join(" ");

type Load = { channel: string; msgs: CtxMsg[] | null; err: string };

function Row({ r }: { r: PreviewRow }) {
  const a = r.after;
  const changed = a && !a.masked && (a.name !== r.before.name || bodyOf(a) !== bodyOf(r.before));
  const badges: KitBadge[] = [...(!a ? [{ text: "丢弃", tone: "danger" as const }] : []), ...(a?.masked ? [{ text: "已屏蔽", tone: "warning" as const }] : []), ...(changed ? [{ text: "已改", tone: "primary" as const }] : [])];
  // 丢弃的一行整行变淡, 正文划掉; 留下的正文用正文色
  return (
    <KitRow
      size="sm"
      title={a?.name ?? r.before.name}
      dim={!a}
      value={new Date(r.before.ts).toLocaleTimeString(LOCALE, TIME)}
      badges={badges}
      sub={<span className={a ? "text-sem-text" : "line-through"}>{bodyOf(a ?? r.before)}</span>}
    />
  );
}

/** 预览: 选一个群取最近消息, 用协议的过滤器 (与服务端同一份) 算出令牌看到的样子; 跟着未保存的规则实时变。 */
export function CtxPreview({ filter }: { filter: CtxFilter | null }) {
  const snap = useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
  const [load, setLoad] = useState<Load>({ channel: "", msgs: null, err: "" });
  const pick = (channel: string) => setLoad({ channel, msgs: null, err: "" });

  useEffect(() => {
    const channel = load.channel;
    if (!channel) return;
    let live = true;
    const roomName = roomTitle(snap.chats, channel);
    void api<{ messages: Envelope[] }>(`${fill(PATH_CHAT_MESSAGES, channel)}?${QUERY_BEFORE}=${Number.MAX_SAFE_INTEGER}&${QUERY_LIMIT}=${PREVIEW_COUNT}`).then(
      (r) => {
        const msgs = (r.messages ?? []).flatMap((ev) => {
          const m = ctxFromEnvelope(ev, { roomName });
          return m && !m.gone ? [m] : [];
        });
        if (live) setLoad((x) => (x.channel === channel ? { ...x, msgs } : x));
      },
      (e) => live && setLoad((x) => (x.channel === channel ? { ...x, err: errText(e) } : x)),
    );
    return () => {
      live = false;
    };
  }, [load.channel]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => (load.msgs ? previewRows(load.msgs, filter) : []), [load.msgs, filter]);
  const dropped = rows.filter((r) => !r.after).length;

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <Field label="预览" description={load.msgs ? `最近 ${rows.length} 条, 丢弃 ${dropped} 条` : "选一个群, 看令牌读到的样子"}>
        <Select value={load.channel} onValueChange={pick}>
          <SelectTrigger className="w-full" data-ctx-preview-room="">
            <SelectValue placeholder="选一个群" />
          </SelectTrigger>
          <SelectContent position="popper" className="max-h-72">
            {snap.chats.map((c) => (
              <SelectItem key={c.channel} value={c.channel}>
                {titleOf(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {!load.channel ? (
        <KitQuiet icon={<Eye />}>预览不会保存, 跟着左边的规则实时变</KitQuiet>
      ) : load.err ? (
        <p className="text-xs text-destructive">{load.err}</p>
      ) : !load.msgs ? (
        <KitLoading />
      ) : rows.length ? (
        <div className="min-h-0 overflow-y-auto">
          <KitRowGroup empty={false}>
            {rows.map((r) => (
              <Row key={r.before.seq} r={r} />
            ))}
          </KitRowGroup>
        </div>
      ) : (
        <KitQuiet icon={<Eye />}>这个群还没有消息</KitQuiet>
      )}
    </div>
  );
}
