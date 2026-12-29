import { BINDING_STAGES, bindingNotice, bindingNoticeText, type Binding, type Envelope, type LedgerNoticeSent, type SourceRef } from "@hx-aioa/protocol";
import { senderUid } from "../bots";
import type { Core } from "../core";
import { eventText } from "../event-text";
import { currentNoticeEv, emitNotice } from "../notice/emit";
import { hintRoute } from "../rules/engine";
import type { BindingStep } from "./binding-store";

// 原话落定上线的提醒 (#2259): 经切点 notice.emit 进说原话那个人的收件箱, 点开跳回原话
const VIA: SourceRef = { id: "system:binding", name: "落实" };
const LOUD = hintRoute("loud", "原话落实");

const monthDay = (tz: string) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, month: "2-digit", day: "2-digit" });
  return (ts: number) => f.format(ts);
};

const NOTICE_STEPS = ["merged", "deployed", "verified"] as const;
const stepKey = (b: Pick<Binding, "room" | "seq">, step: string) => `${b.room}:${b.seq}:${step}`;

/** 这句原话已发的落实提醒 (#2259, 外接令牌读总账时核幂等): 走到过的每一步与假完成各查一次去重键, 有就是那一条。 */
export async function sentNotices(core: Core, b: Binding, ev: Envelope | undefined): Promise<LedgerNoticeSent[]> {
  const uid = ev && ev.channel === b.room ? senderUid(core, ev) : undefined;
  if (!uid) return [];
  const at = BINDING_STAGES.indexOf(b.stage);
  const steps: LedgerNoticeSent["step"][] = [...NOTICE_STEPS.filter((s) => BINDING_STAGES.indexOf(s) <= at), ...(b.fake ? [`fake-${b.fake}` as const] : [])];
  const out: LedgerNoticeSent[] = [];
  for (const step of steps) {
    const n = await currentNoticeEv(core, { kind: VIA.id, uid, key: stepKey(b, step) });
    if (n) out.push({ step, id: n.id, ts: n.ts });
  }
  return out;
}

/** 写进库的每一步里, 前进到合入 / 部署 / 实测或新标假完成的, 给说原话的人发一条; 同一原话同一步的去重键相同, 再来也只原地更新。 */
export async function notifyBindings(core: Core, steps: readonly BindingStep[]): Promise<number> {
  let sent = 0;
  for (const { was, now } of steps) {
    const n = bindingNotice(was, now);
    if (!n) continue;
    const ev = await core.store.bySeq(now.seq);
    const uid = ev && ev.channel === now.room ? senderUid(core, ev) : undefined;
    if (!ev || !uid) continue;
    const text = bindingNoticeText(now, n, monthDay(await core.config.tz())(ev.ts), eventText(ev));
    const key = stepKey(now, n.stage ?? `fake-${n.fake}`);
    const fake = !n.stage && !!n.fake;
    const r = await emitNotice(core, { uid, via: VIA, kind: VIA.id, level: fake ? "need_me" : "result", key, text, open: { to: "chat", channel: now.room, seq: now.seq }, ...(fake ? {} : { route: LOUD }) });
    if (r.posted) sent++;
  }
  return sent;
}
