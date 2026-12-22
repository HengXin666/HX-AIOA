import { OP_CALL_DELAY, OP_GROUPS, OP_MODES, OP_PERMS, OP_WAITS, OPS, opAgentReady, type OpDef, type OpGroupId, type OpWait } from "@hx-aioa/protocol";

// Agent 能力文档页 (#1042, 切点 ui.docs.agent.filter) 的纯逻辑: 筛选, 每组计数, 每个 op 的小事实; 文字全部来自协议登记表 ops.ts
export type OpAvail = "ready" | "gap";
export type OpFilter = { wait: OpWait | null; avail: OpAvail | null; q: string };
export const NO_FILTER: OpFilter = { wait: null, avail: null, q: "" };

export const LABEL = {
  perm: "权限",
  wait: "结果",
  requests: "CF 请求",
  mode: "方式",
  since: "起",
  sensitive: "敏感",
  gap: "Agent 暂不可用",
  ready: "Agent 可用",
  call: "一次往返",
  id: "op",
  http: "HTTP",
  web: "Web 上",
  yes: "人能点",
  none: "没有符合筛选的能力",
} as const;

const textOf = (op: OpDef) => [op.id, op.title, op.surfaces.cli ?? "", op.surfaces.http ?? ""].join(" ").toLowerCase();

export function matchOp(op: OpDef, f: OpFilter): boolean {
  if (f.wait && op.cost.wait !== f.wait) return false;
  if (f.avail && (f.avail === "ready") !== opAgentReady(op)) return false;
  const q = f.q.trim().toLowerCase();
  return !q || textOf(op).includes(q);
}

export const filtered = (f: OpFilter, ops: readonly OpDef[] = OPS): OpDef[] => ops.filter((o) => matchOp(o, f));

export type GroupLine = { id: OpGroupId; title: string; purpose: string; n: number; gaps: number };
export function groupLines(f: OpFilter, ops: readonly OpDef[] = OPS): GroupLine[] {
  const hit = filtered(f, ops);
  return OP_GROUPS.map((g) => {
    const mine = hit.filter((o) => o.group === g.id);
    return { ...g, n: mine.length, gaps: mine.filter((o) => !opAgentReady(o)).length };
  });
}

/** 选中的组: 地址里的组, 不认识就取第一个有命中的组。 */
export function pickGroup(seg: string | undefined, lines: GroupLine[]): OpGroupId {
  const known = lines.find((l) => l.id === seg);
  return (known ?? lines.find((l) => l.n > 0) ?? lines[0]!).id;
}

export const permOf = (op: OpDef) => OP_PERMS.find((p) => p.id === op.perm)!;
export const waitOf = (op: OpDef) => OP_WAITS.find((w) => w.id === op.cost.wait);

export type OpFact = { label: string; value: string; hint?: string };
/** 行上的一排小事实: 权限, 结果多久到, 每次几个 CF 请求, 调用方式, 自哪版起。 */
export function opFacts(op: OpDef): OpFact[] {
  const perm = permOf(op);
  const wait = waitOf(op);
  const facts: OpFact[] = [
    { label: LABEL.perm, value: perm.title, hint: perm.means },
    { label: LABEL.wait, value: wait ? wait.title : LABEL.call, hint: wait ? `${wait.cost}; ${wait.delay}` : OP_CALL_DELAY },
    { label: LABEL.requests, value: String(op.cost.requests), hint: wait?.cost },
    { label: LABEL.mode, value: OP_MODES[op.mode] },
  ];
  const since = [op.since, op.issue].filter(Boolean).join(" ");
  if (since) facts.push({ label: LABEL.since, value: since });
  return facts;
}

/** 展开后的说明: 权限意味着什么, 结果多久到, 花多少请求。 */
export function opDetail(op: OpDef): OpFact[] {
  const perm = permOf(op);
  const wait = waitOf(op);
  return [
    { label: perm.title, value: perm.means },
    { label: LABEL.wait, value: wait ? `${wait.title}, ${wait.delay}; ${wait.cost}` : OP_CALL_DELAY },
  ];
}
