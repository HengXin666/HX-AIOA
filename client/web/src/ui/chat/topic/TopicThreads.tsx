import { PATH_CHAT_THREAD, PATH_CHAT_TOPIC_THREADS, POINT_TOPIC_THREADS, THREAD_ESCALATE_LABEL, THREAD_KIND_LABEL, THREAD_STATE_LABEL, topicThreadsView, type ThreadEntry, type ThreadList, type ThreadRead, type ThreadState, type ThreadView, type TopicAcceptance, type TopicThreadAcceptRow } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { api, fill } from "../../../core/auth";
import { KitError, KitFold, KitLoading, KitQuiet, KitRow, KitRowGroup, type KitTone } from "../../kit";
import { topicWhen } from "./parts";

// 切点 ui.topic.threads (#2425, 登记 #2507, 常量 POINT_TOPIC_THREADS): 议题卡里的 "协作" 分段, 列挂在本议题下的协作线程, 点开一行是它的类型化时间线;
// 画什么由协议 core topicThreadsView (thread-view.ts) 算, 安卓 TopicThreads.kt 同名实现; 升级行带收件人, 已读与接手 (#2545; 收件人单独第二行, 同安卓, #2582)
const STATE_TONE: Partial<Record<ThreadState, KitTone>> = { accepted: "success", rejected: "danger", escalated: "warning", resulted: "primary" };
const PASS_TONE: Record<TopicThreadAcceptRow["passes"], KitTone> = { yes: "success", no: "danger", unknown: "muted" };

/** 这条线程标过的验收 (#2548): 每条 状态 + 来源 (谁验的, 来自哪条 accept) + 何时; 没有就不画。 */
function Accepts({ rows }: { rows: TopicThreadAcceptRow[] }) {
  if (!rows.length) return null;
  return (
    <KitRowGroup empty={false}>
      {rows.map((a) => (
        <KitRow key={a.id} size="sm" title={`验收 · ${a.text}`} sub={[a.sub, a.at && topicWhen(a.at)].filter(Boolean).join(" · ")} lines={2} badges={[{ text: a.passText, tone: PASS_TONE[a.passes] }]} arrow={false} attrs={{ "data-thread-accept": a.id }} />
      ))}
    </KitRowGroup>
  );
}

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

/** 议题卡里的协作分段: 没有线程也没有升级时不画; acceptance 是议题卡的验收, 每条线程展开时先列它标过的那几条。 */
export function TopicThreads({ channel, topic, last, acceptance }: { channel: string; topic: number; last: number; acceptance?: TopicAcceptance[] }) {
  const [list, setList] = useState<ThreadList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    api<ThreadList>(fill(PATH_CHAT_TOPIC_THREADS, channel, String(topic))).then(setList, (e: Error) => setErr(e.message));
  };
  useEffect(load, [channel, topic, last]);
  if (err) return <KitError title="协作线程没取到" reason={err} onRetry={load} />;
  if (!list) return <KitLoading rows={1} />;
  const view = topicThreadsView(list, acceptance);
  if (view.empty) return null;
  return (
    <KitFold title="协作" summary={view.summary} defaultOpen>
      <KitRowGroup empty={false}>
        {view.rows.map((r, i) => (
          <KitRow
            key={r.id}
            size="sm"
            title={r.title}
            sub={r.sub}
            badges={STATE_TONE[r.state] ? [{ text: THREAD_STATE_LABEL[r.state], tone: STATE_TONE[r.state] }] : undefined}
            attrs={{ "data-thread": r.id, "data-point": POINT_TOPIC_THREADS }}
            open={
              <>
                <Accepts rows={r.accepts} />
                <Timeline channel={channel} thread={list.threads[i]!} />
              </>
            }
          />
        ))}
        {view.escalations.map((e) => (
          <KitRow key={`e${e.id}`} size="sm" title={e.title} sub={<>{[e.sub, topicWhen(e.at)].join(" · ")}{e.rcpts && <><br />{e.rcpts}</>}</>} lines={3} tone="warning" badges={e.claim ? [{ text: e.claim, tone: e.claimed ? "success" : "warning" }] : undefined} attrs={{ "data-thread-esc": String(e.id) }} />
        ))}
      </KitRowGroup>
      {!list.threads.length && <KitQuiet>还没有协作线程。Agent 之间交接时在这里出现</KitQuiet>}
    </KitFold>
  );
}
