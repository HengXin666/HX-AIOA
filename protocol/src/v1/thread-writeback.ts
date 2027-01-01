import { CTX_MENTION_PREFIX } from "./ctx";
import type { Thread, ThreadEntry, ThreadEvidence } from "./thread";
import { threadWritebackLine } from "./thread-flow";
import { TOPIC_TEXT_MAX } from "./topic";
import { TOPIC_ACCEPT_MAX, TOPIC_DELIVERY_MAX, TOPIC_TEST_FAILED, TOPIC_TRACK_ID_MAX, TOPIC_TRACK_TEXT_MAX, type TopicAcceptance, type TopicDelivery, type TopicOwner, type TopicTrack } from "./topic-fields";

// 协作线程落到议题卡 (#2501, 补 #2425): 被接受的结论写进 L2 (#2423) 的 delivery / acceptance, 评审写 acceptance[].passes, 移交换负责人
// 都是纯函数, 是切点 thread.result.writeback 与 thread.transfer.owner 的 core; 服务端只负责按结果写卡 (server/src/ctx/thread.ts)

// delivery.state 的原样字眼: 线程里被接受; 实测按退出码写通过 / 没过 (没过同 topic-fields TOPIC_TEST_FAILED)
export const THREAD_DELIVERY_ACCEPTED = "accepted";
export const THREAD_TEST_PASSED = "passed";

export type ThreadWritebackIn = { thread: Pick<Thread, "id" | "mode" | "packet">; result?: ThreadEntry; accept: ThreadEntry; topic: TopicTrack & { card: { story?: string } } };
export type ThreadWritebackCtx = { names: { from: string; to: string }; by: string; now: number };
// 议题卡改动: 给了哪项写哪项 (数组是整份, 已并好原有的); 没给的不动
export type ThreadWriteback = { story?: string; delivery?: TopicDelivery[]; acceptance?: TopicAcceptance[] };

const URL_RE = /^https?:\/\/\S+$/;
const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);
const same = (a: string, b: string) => a.trim() === b.trim();
const withEvidence = (old: string | undefined, add: string) => (!old ? add : old.includes(add) ? old : clip(`${old}; ${add}`, TOPIC_TRACK_TEXT_MAX));

function stateOf(v: ThreadEvidence): string {
  if (v.kind !== "test" || v.exit === undefined) return THREAD_DELIVERY_ACCEPTED;
  return v.exit === 0 ? THREAD_TEST_PASSED : TOPIC_TEST_FAILED;
}

/** 结果的证据并进 delivery: 按 kind+ref 去重, 已有的原样不动 (不覆盖 merged 之类的字眼)。 */
export function mergeDelivery(had: readonly TopicDelivery[], evidence: readonly ThreadEvidence[], now: number): TopicDelivery[] | undefined {
  const out = [...had];
  for (const v of evidence) {
    const ref = clip(v.ref.trim(), TOPIC_TRACK_ID_MAX);
    if (!ref || out.some((d) => d.kind === v.kind && d.ref === ref) || out.length >= TOPIC_DELIVERY_MAX) continue;
    out.push({ kind: v.kind, ref, state: stateOf(v), at: now, ...(v.url && v.url.length <= TOPIC_TRACK_TEXT_MAX && URL_RE.test(v.url) ? { url: v.url } : {}) });
  }
  return out.length > had.length ? out : undefined;
}

/** 交接包的验收几条落到议题卡: 同文的改 (edit), 没有的新增 (passes 由 fresh 给); 超上限的不加。 */
function mergeAcceptance(had: readonly TopicAcceptance[], texts: readonly string[], idPrefix: string, edit: (a: TopicAcceptance) => TopicAcceptance, fresh: TopicAcceptance["passes"]): TopicAcceptance[] {
  const out = [...had];
  texts.forEach((text, i) => {
    const at = out.findIndex((a) => same(a.text, text));
    if (at >= 0) out[at] = edit(out[at]!);
    else if (out.length < TOPIC_ACCEPT_MAX && text.trim()) out.push(edit({ id: clip(`${idPrefix}-${i + 1}`, TOPIC_TRACK_ID_MAX), text: clip(text.trim(), TOPIC_TRACK_TEXT_MAX), passes: fresh }));
  });
  return out;
}

const changed = (a: readonly TopicAcceptance[] | undefined, b: readonly TopicAcceptance[]) => JSON.stringify(a ?? []) !== JSON.stringify(b);

/** 切点 thread.result.writeback 的 core。委派 / 移交 / 会诊: 证据进 delivery, 交接包验收进 acceptance (只附证据, 不改 passes, 同 topic.acceptance.judge), 来龙去脉加一行;
 *  评审: 交接包列的验收 (没列就是议题卡上全部未通过的) 写 passes=yes, by / at 是评审方与此刻, via 记线程与 accept 的 seq, 服务端以 writer=review 写 (验收路径)。 */
export function threadWriteback(x: ThreadWritebackIn, c: ThreadWritebackCtx): ThreadWriteback {
  const { thread: t, topic } = x;
  const had = topic.acceptance ?? [];
  const story = (line: string) => [topic.card.story, line].filter(Boolean).join("\n").slice(-TOPIC_TEXT_MAX);
  if (t.mode === "review") {
    const texts = t.packet.acceptance.length ? t.packet.acceptance : had.filter((a) => a.passes !== "yes").map((a) => a.text);
    // 谁 (by, 显示名进 via.name), 何时 (at), 来自哪个线程结论 (via: 线程 + 这条 accept 的 seq, #2548); 证据原样不动
    const via = { thread: t.id, seq: x.accept.seq, name: clip(c.names.to, TOPIC_TRACK_ID_MAX) };
    const acceptance = mergeAcceptance(had, texts, t.id, (a) => ({ ...a, passes: "yes", by: c.by, at: c.now, via }), "yes");
    const line = `协作 ${t.id} (评审 ${c.names.from} → ${c.names.to}) 接受${texts.length ? `: ${texts.join("; ")}` : ""}`;
    return { story: story(line), ...(changed(topic.acceptance, acceptance) ? { acceptance } : {}) };
  }
  const r = x.result;
  if (r?.kind !== "result") return {};
  const refs = r.evidence.map((v) => `${v.kind} ${v.url ?? v.ref}`).join(", ");
  const note = clip(`协作 ${t.id} 结果 #${r.seq}${refs ? `: ${refs}` : ""}`, TOPIC_TRACK_TEXT_MAX);
  const acceptance = mergeAcceptance(had, t.packet.acceptance, t.id, (a) => ({ ...a, evidence: withEvidence(a.evidence, note) }), "unknown");
  const delivery = mergeDelivery(topic.delivery ?? [], r.evidence, c.now);
  return { story: story(threadWritebackLine(t, c.names, r)), ...(delivery ? { delivery } : {}), ...(changed(topic.acceptance, acceptance) ? { acceptance } : {}) };
}

const bare = (id: string) => (id.startsWith(CTX_MENTION_PREFIX) ? id.slice(CTX_MENTION_PREFIX.length) : id);

export type ThreadTransferIn = { owner?: TopicOwner; from: string; to: string; toName: string; now: number };
export type ThreadTransferOut = { owner?: TopicOwner; why?: string };
export const ERR_TRANSFER_OWNER_MOVED = "负责人已不是移交的发起方, 不改";

/** 切点 thread.transfer.owner 的 core: 移交线程接收方复述后, 负责人换成接收方, parent 记发起方; 租约按原来的时长从此刻顺延 (原来没设是 0)。
 *  负责人这时已不是发起方 (被别人改过) 就不改。 */
export function threadTransferOwner(x: ThreadTransferIn): ThreadTransferOut {
  if (x.owner && bare(x.owner.id) !== bare(x.from)) return { why: ERR_TRANSFER_OWNER_MOVED };
  if (x.owner && bare(x.owner.id) === bare(x.to)) return {};
  const span = x.owner?.lease && x.owner.at ? x.owner.lease - x.owner.at : 0;
  return { owner: { id: x.to, name: clip(x.toName.trim() || x.to, TOPIC_TRACK_ID_MAX), lease: span > 0 ? x.now + span : 0, parent: x.from, at: x.now } };
}
