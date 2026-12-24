import type { AopPointDef, AopReach } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { claimOf, pathOf } from "./merge";
import type { AopAcct, AspectMeta } from "./types";

// 链由谁的切面组成 (设计 docs/design/aop.md 第 3.5 节) 与段内先后 (第 3.3 节)
export type Ranked = AspectMeta & { plugin: string; seg?: number; via?: readonly AopReach[] };
const ROOM_KEYS = ["room", "channel", "chat"] as const;

const roomOf = (input: unknown) => ROOM_KEYS.some((k) => typeof pathOf(input, k) === "string" && pathOf(input, k) !== "");
const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);
const legacyOf = (a: AspectMeta) => !a.mode && !a.writes && !a.reach;

function known(core: Core, uid: string): boolean {
  try {
    return !!core.users?.get?.(uid);
  } catch {
    return false;
  }
}

function ownerOf(core: Core): string | undefined {
  try {
    return str(core.users?.ownerId?.());
  } catch {
    return undefined;
  }
}

/** 主体账号与按 reach 能进链的账号; 主体取不到或不是本部署的账号时 accts 为 null, 退回 "任一账号启用" (兼容现有插件)。 */
export function chainAccounts(core: Core, def: AopPointDef | undefined, input: unknown): { subject?: string; accts: AopAcct[] | null } {
  const subject = str(pathOf(input, def?.subjectAt));
  if (!subject || !known(core, subject)) return { ...(subject ? { subject } : {}), accts: null };
  const accts: AopAcct[] = [{ uid: subject, via: [] }];
  for (const r of def?.reach ?? []) {
    const uid = r === "agent-issuer" ? str(pathOf(input, "grant.uid")) : r === "room-owner" && !roomOf(input) ? undefined : ownerOf(core);
    if (!uid || uid === subject) continue;
    const at = accts.find((a) => a.uid === uid);
    if (at) at.via = [...at.via, r];
    else accts.push({ uid, via: [r] });
  }
  return { subject, accts };
}

/** 经别的账号进来的切面要声明对得上的 reach (旧切面不限); agent-issuer 只对 claim 归它的入参; 带 reach 的不能是 replace。 */
function admitted(a: Ranked, def: AopPointDef | undefined, input: unknown): boolean {
  if (!a.seg || !a.via?.length) return true;
  if (a.mode === "replace") return false;
  if (legacyOf(a)) return true;
  const via = a.via.filter((r) => a.reach?.includes(r));
  if (!via.length) return false;
  const owners = claimOf(def, input);
  return via.some((r) => r !== "agent-issuer") || !owners.length || owners.includes(a.plugin);
}

/** 段内按 before / after 拓扑排, 没声明的保持原有先后 (宿主给的已按插件 id 排); 成环时不排, 记一次。 */
function topo<A extends Ranked>(group: A[], point: string): A[] {
  if (!group.some((a) => a.before?.length || a.after?.length)) return group;
  const ids = new Set(group.map((a) => a.plugin));
  const outer = new Map<string, Set<string>>(group.map((a) => [a.plugin, new Set<string>()]));
  for (const a of group) {
    for (const b of a.after ?? []) if (ids.has(b)) outer.get(b)!.add(a.plugin);
    for (const b of a.before ?? []) if (ids.has(b)) outer.get(a.plugin)!.add(b);
  }
  const out: A[] = [];
  const left = [...group];
  while (left.length) {
    const i = left.findIndex((a) => ![...(outer.get(a.plugin) ?? [])].some((o) => left.some((l) => l.plugin === o)));
    if (i < 0) {
      console.error(`切点 ${point} 上 before / after 成环, 按插件 id 排`);
      return group;
    }
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

/** 排好的链: 先按来源段 (主体, 群主, Agent 颁发者, 部署主人), 段内拓扑; 链外的 (reach 不符) 去掉。 */
export function arrange<A extends Ranked>(chain: readonly A[], point: string, def: AopPointDef | undefined, input: unknown): A[] {
  const kept = chain.filter((a) => {
    const ok = admitted(a, def, input);
    if (!ok && a.mode === "replace") console.error(`切面 ${a.plugin} 经 reach 进 ${point} 却是 replace, 不进链`);
    return ok;
  });
  const segs = [...new Set(kept.map((a) => a.seg ?? 0))].sort((x, y) => x - y);
  return segs.flatMap((s) => topo(kept.filter((a) => (a.seg ?? 0) === s), point));
}
