import { PATH_CHAT_THREAD, PATH_CHAT_TOPIC_THREADS, THREAD_ESCALATE_LABEL, THREAD_KIND_LABEL, THREAD_MODE_LABEL, THREAD_STATE_LABEL, type ThreadEntry, type ThreadList, type ThreadRead, type ThreadState, type ThreadView } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { api, fill } from "../../../core/auth";
import { KitError, KitFold, KitLoading, KitQuiet, KitRow, KitRowGroup, type KitTone } from "../../kit";
import { topicWhen } from "./parts";

// 切点 ui.topic.threads 的 core (#2425): 议题卡里的 "协作" 分段, 列挂在本议题下的协作线程, 点开一行是它的类型化时间线; 安卓 TopicThreads.kt 同名实现
const STATE_TONE: Partial<Record<ThreadState, KitTone>> = { accepted: "success", rejected: "danger", escalated: "warning", resulted: "primary" };

/** 一条线程一行: 发起方 → 接收方 · 模式 · 状态 · 第 N 轮。 */
export const threadTitle = (t: ThreadView): string => `${t.fromName} → ${t.toName} · ${THREAD_MODE_LABEL[t.mode]} · ${THREAD_STATE_LABEL[t.state]} · 第 ${t.round} 轮`;

/** 时间线一条的正文: 只陈述内容。 */
export function entryText(e: ThreadEntry): string {
  switch (e.kind) {
    case "request":
      return `目标: ${e.packet.goal}${e.packet.acceptance.length ? ` · 验收: ${e.packet.acceptance.join("; ")}` : ""}`;
    case "ack":
      return e.restate;
    case "answer":
      return `回 #${e.re}: ${e.text}`;
    case "result":
      return `${e.text} · 证据: ${e.evidence.map((v) => `${v.kind} ${v.ref}${v.exit !== undefined ? ` (退出码 ${v.exit})` : ""}`).join(", ")}`;
    case "accept":
      return `接受 #${e.re}`;
    case "reject":
      return `驳回 #${e.re}: ${e.why}`;
    case "escalate":
      return `${THREAD_ESCALATE_LABEL[e.why]}${e.text ? `: ${e.text}` : ""}`;
    default:
      return e.text;
  }
}

function Timeline({ channel, thread }: { channel: string; thread: ThreadView }) {
  const [r, setR] = useState<ThreadRead | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    api<ThreadRead>(fill(PATH_CHAT_THREAD, channel, thread.id)).then(setR, (e: Error) => setErr(e.message));
  };
  useEffect(load, [channel, thread.id, thread.seq]);
  if (err) return <KitError title="线程没取到" reason={err} onRetry={load} />;
  if (!r) return <KitLoading rows={3} />;
  return (
    <KitRowGroup empty={false}>
      {r.entries.map((e) => (
        <KitRow key={e.seq} size="sm" title={`#${e.seq} ${THREAD_KIND_LABEL[e.kind]} · ${e.from === thread.from ? thread.fromName : e.from === thread.to ? thread.toName : e.from}`} sub={`${entryText(e)} · ${topicWhen(e.at)}`} lines={3} attrs={{ "data-thread-entry": `${thread.id}#${e.seq}` }} />
      ))}
    </KitRowGroup>
  );
}

/** 议题卡里的协作分段: 没有线程也没有升级时不画。 */
export function TopicThreads({ channel, topic, last }: { channel: string; topic: number; last: number }) {
  const [list, setList] = useState<ThreadList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    api<ThreadList>(fill(PATH_CHAT_TOPIC_THREADS, channel, String(topic))).then(setList, (e: Error) => setErr(e.message));
  };
  useEffect(load, [channel, topic, last]);
  if (err) return <KitError title="协作线程没取到" reason={err} onRetry={load} />;
  if (!list) return <KitLoading rows={1} />;
  if (!list.threads.length && !list.escalations.length) return null;
  const esc = list.escalations.length ? ` · ${list.escalations.length} 次升级` : "";
  return (
    <KitFold title="协作" summary={`${list.threads.length} 条线程${esc}`} defaultOpen>
      <KitRowGroup empty={false}>
        {list.threads.map((t) => (
          <KitRow key={t.id} size="sm" title={threadTitle(t)} sub={t.packet.goal} badges={STATE_TONE[t.state] ? [{ text: THREAD_STATE_LABEL[t.state], tone: STATE_TONE[t.state] }] : undefined} attrs={{ "data-thread": t.id }} open={<Timeline channel={channel} thread={t} />} />
        ))}
        {list.escalations.map((e) => (
          <KitRow key={`e${e.id}`} size="sm" title={`升级 · ${THREAD_ESCALATE_LABEL[e.why]}${e.shadow ? " (影子期, 只记不拦)" : ""}`} sub={`#${e.seq} 接力第 ${e.hop} 层${e.thread ? ` · 线程 ${e.thread}` : ""} · ${topicWhen(e.at)}`} tone="warning" attrs={{ "data-thread-esc": String(e.id) }} />
        ))}
      </KitRowGroup>
      {!list.threads.length && <KitQuiet>还没有协作线程。Agent 之间交接时在这里出现</KitQuiet>}
    </KitFold>
  );
}
