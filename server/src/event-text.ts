import { MAX_TITLE_LENGTH, previewOfEnvelope, type Envelope, type EventData } from "@hx-aioa/protocol";

// 纯文本 -> event 数据: 标题取首行 (截断), 原文完整放在 summary
export function textToEventData(text: string, title?: string): EventData {
  const first = (title ?? text.split("\n")[0] ?? "").slice(0, MAX_TITLE_LENGTH) || "消息";
  const data: EventData = { title: first, severity: "normal" };
  if (title || text !== first) data.summary = text;
  return data;
}

// 一条事件的全文: summary 以标题开头时就是原文, 否则取预览
export function eventText(ev: Envelope): string {
  if (ev.kind === "event" && ev.data.summary && ev.data.summary.startsWith(ev.data.title)) return ev.data.summary;
  return previewOfEnvelope(ev);
}

// 旧 msg 表的 body 是 {kind:"text",text} JSON, 别的原样当文本
function msgBodyText(raw: string): string {
  try {
    const b = JSON.parse(raw) as { kind?: string; text?: unknown };
    return b.kind === "text" && typeof b.text === "string" ? b.text : raw;
  } catch {
    return raw;
  }
}

/** 一次性把旧 msg 表并入 ev, 保留原 seq, 旧客户端补拉不断档 (从 store.ts 挪来, #1606 给 store.ts 让出行数)。 */
export function migrateLegacy(sql: SqlStorage, strip: (ev: Envelope) => string, groupOf: (ev: Envelope) => string | null): void {
  const rows = sql.exec<{ seq: number; ts: number; src: string; cid: string | null; body: string }>("SELECT seq, ts, src, cid, body FROM msg ORDER BY seq").toArray();
  for (const r of rows) {
    const ev: Envelope = {
      id: `m_${r.seq}`,
      seq: r.seq,
      ts: r.ts,
      kind: "event",
      source: { id: r.src, name: r.src },
      priority: "happening",
      data: textToEventData(msgBodyText(r.body)),
    };
    if (r.cid) ev.cid = r.cid;
    sql.exec("INSERT INTO ev (seq, id, ts, kind, dedupe, body, grp) VALUES (?, ?, ?, ?, NULL, ?, ?)", r.seq, ev.id, ev.ts, ev.kind, strip(ev), groupOf(ev));
  }
  sql.exec("DROP TABLE msg");
}

