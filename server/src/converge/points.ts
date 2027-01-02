import { migrateApplyCore, migrateDomainCore, type MigrateStep, needMeCollectCore, topicChildWriteCore, topicGateSetCore, turnAttachCore, unsortedAttachCore, unsortedListCore, type ChatPlace, type CtxGrant, type TopicUnsortedItem, type Topic, type Domain, type DomainMove, type MigrateDomainMode, type NeedMeItem, type NeedMeTriage, type TopicChild, type TopicGate, type TopicGateState } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { aop } from "../aop/run";

// 概念收敛的切点 (#2426 L7): 业务代码只经这里调, core: 是协议里的纯函数, 插件在 aspects 里按同名切点包在外面
export type ConvergePoints = {
  "topic.child.write": { in: { topic: number; by: string; children: TopicChild[]; inputs: TopicChild[] }; out: { children: TopicChild[]; deny?: string } };
  "topic.gate.set": { in: { topic: number; by: string; main: boolean; now: number; gate?: TopicGate; next: TopicGateState }; out: { gate?: TopicGate; deny?: string } };
  "need_me.collect": { in: { uid: string; now: number; triage: NeedMeTriage; items: NeedMeItem[] }; out: { items: NeedMeItem[] } };
  "turn.attach": { in: { room: string; by: string; topic?: number; unsorted?: number }; out: { topic?: number; open?: string } };
  "topic.unsorted.list": { in: { room: string; viewer: string; now: number; grants: CtxGrant[] }; out: { items: TopicUnsortedItem[] } };
  "topic.unsorted.attach": { in: { grant: CtxGrant; by: string; topic?: Topic; issuer: boolean; owner: boolean; now: number }; out: { deny?: string } };
  "migrate.domain": { in: { uid: string; mode: MigrateDomainMode; domains: Domain[]; places: ChatPlace[] }; out: { moves: DomainMove[] } };
  "migrate.domain.apply": { in: { uid: string; steps: MigrateStep[] }; out: { steps: MigrateStep[]; deny?: string } };
};
type In<P extends keyof ConvergePoints> = ConvergePoints[P]["in"];

export const childWrite = (core: Core, x: In<"topic.child.write">) => aop.runSync(core, "topic.child.write", x, topicChildWriteCore);
export const gateSet = (core: Core, x: In<"topic.gate.set">) => aop.runSync(core, "topic.gate.set", x, topicGateSetCore);
export const needMeCollect = (core: Core, x: In<"need_me.collect">) => aop.runSync(core, "need_me.collect", x, needMeCollectCore);
export const turnAttach = (core: Core, x: In<"turn.attach">) => aop.runSync(core, "turn.attach", x, turnAttachCore);
export const migrateDomain = (core: Core, x: In<"migrate.domain">) => aop.runSync(core, "migrate.domain", x, migrateDomainCore);
export const migrateApply = (core: Core, x: In<"migrate.domain.apply">) => aop.runSync(core, "migrate.domain.apply", x, migrateApplyCore);
export const unsortedList = (core: Core, x: In<"topic.unsorted.list">) => aop.runSync(core, "topic.unsorted.list", x, (v) => unsortedListCore(v));
export const unsortedAttach = (core: Core, x: In<"topic.unsorted.attach">) => aop.runSync(core, "topic.unsorted.attach", x, unsortedAttachCore);
