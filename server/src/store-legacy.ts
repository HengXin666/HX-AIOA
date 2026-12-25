import type { Envelope } from "@hx-aioa/protocol";
import { textToEventData } from "./event-text";

// 旧 msg 表的 body 是 {kind:"text",text} JSON, 别的原样当文本
function msgBodyText(raw: string): string {
  try {
    const b = JSON.parse(raw) as { kind?: string; text?: unknown };
    return b.kind === "text" && typeof b.text === "string" ? b.text : raw;
  } catch {
    return raw;
  }
}

/** 一次性把旧 msg 表并入 ev, 保留原 seq, 旧客户端补拉不断档 (从 store.ts 挪出, #1606 让出行数)。 */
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

