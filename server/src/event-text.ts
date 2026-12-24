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
