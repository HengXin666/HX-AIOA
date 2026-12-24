// 派活前后对比模拟 (#1158 P4): 同一批同模型 Agent, 同一串任务, 分别按 "现状" 与 "方案后" 的挑人和换人规则跑, 打出数字表与 SVG 图
// 只读, 不碰真网关。方案后直接调真代码: 协议 rankDispatch / quotaOutOf (ctx.dispatch.pick 的 core) 与 CLI candidatesOf / failCore;
// 现状按 #1158 之前 main (cd33ded9) 的规则写在下面 OLD_*: 调度方按职位找名字, 找不到在整份列表里挑空闲的; 402 被包成 502 原样重试一次, 再只在同组换, 换不到就卡住
// 用法: node --import tsx tools/dispatch-sim.ts [--seed 1158] [--tasks 200] [--svg out.svg] [--json]
import { writeFileSync } from "node:fs";
import { quotaOutOf, rankDispatch, type CtxGatewayAgent } from "@hx-aioa/protocol";
import { candidatesOf, failCore } from "../cli/src/ctx-failover.mjs";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
const SEED = Number(arg("--seed", "1158"));
const TASKS = Number(arg("--tasks", "200"));
// 场景 (方案第 3 节 P4): 40 个同模型 Agent, 12 个已接入 (其中 4 个额度用完但看着待命), 28 个未使用 (其中 6 个额度用完)
const ATTACHED = 12, ATTACHED_OUT = 4, FRESH = 28, FRESH_OUT = 6;
const ROLES = ["网关开发", "安卓开发", "前端开发", "调度开发", "测试", "文档", "运维", "产品", "设计", "评审"];
const MAX_ATTEMPTS = 3;
const ATTACHED_GROUP = "AIOA使用中/待命", FRESH_GROUP = "未使用/空闲", OUT_GROUP = "未使用/额度用完";

type Agent = { agentId: string; name: string; group: string; left: number; known: boolean; busyUntil: number; marked: boolean };
type Stats = { dispatched: number; reused: number; bounced402: number; stuck: number; newAttach: number };
type Result = Stats & { attached: number; idleWithQuota: number; poolOut: number; reuseRate: number };

/** 可复现的随机数 (mulberry32)。 */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 同一批 Agent: 用完的读数读不出 (网关 /quota 不给或旧了), 所以看着空闲; 其余一半读得出。 */
function fleet(r: () => number): Agent[] {
  const mk = (i: number, attached: boolean, out: boolean): Agent => ({ agentId: `bot${i}`, name: attached ? `${ROLES[i % ROLES.length]}-${i}` : `未命名-${i}`, group: attached ? ATTACHED_GROUP : FRESH_GROUP, left: out ? 0 : 30 + Math.floor(r() * 70), known: !out && r() < 0.5, busyUntil: 0, marked: false });
  return [...Array.from({ length: ATTACHED }, (_, i) => mk(i, true, i < ATTACHED_OUT)), ...Array.from({ length: FRESH }, (_, i) => mk(ATTACHED + i, false, i < FRESH_OUT))].sort(() => r() - 0.5);
}

const attachedOf = (a: Agent) => a.group.startsWith("AIOA使用中");
/** 调度方看到的列表行 (同 GET /ctx/agents?quota=1): 读得出才有 quotaLeft; 方案后带 402 记号。 */
const rowOf = (a: Agent, now: number, withMark: boolean): CtxGatewayAgent => ({ gateway: "gw", gatewayName: "VPS", agentId: a.agentId, name: a.name, group: a.group, busy: a.busyUntil > now, ...(attachedOf(a) ? { attached: true } : {}), ...(a.known ? { quotaLeft: a.left } : {}), ...(withMark && a.marked ? { quotaOut: true } : {}) });

// 现状 (#1158 之前, 模型是推断的): 调度方按职位找名字, 职位对得上的已接入 Agent 空闲就用它; 对不上就当成要新接一个,
// 先在 未使用 里按列表顺序取第一个空闲且读数不为 0 的, 未使用 没有再看整份列表 (方案第 2 节 "名字对不上会不会新接人")
function OLD_PICK(list: Agent[], role: string, now: number): Agent | undefined {
  const free = (a: Agent) => a.busyUntil <= now && !(a.known && a.left === 0);
  return list.find((a) => attachedOf(a) && a.name.startsWith(`${role}-`) && free(a)) ?? list.find((a) => !attachedOf(a) && free(a)) ?? list.find(free);
}
// 现状换人: 只在同组, 不忙, 没试过, 读得出剩余额度的里挑剩得最多的
function OLD_NEXT(list: Agent[], from: Agent, tried: Set<string>, now: number): Agent | undefined {
  return list.filter((a) => a.group === from.group && a.busyUntil <= now && !tried.has(a.agentId) && a.known && a.left > 0).sort((x, y) => y.left - x.left)[0];
}

async function run(mode: "old" | "new"): Promise<Result> {
  const r = rng(SEED);
  const list = fleet(r);
  const s: Stats = { dispatched: 0, reused: 0, bounced402: 0, stuck: 0, newAttach: 0 };
  const byId = new Map(list.map((a) => [a.agentId, a]));
  for (let t = 0; t < TASKS; t++) {
    const now = t, role = ROLES[Math.floor(r() * ROLES.length)]!, cost = 2 + Math.floor(r() * 5), dur = 3 + Math.floor(r() * 10);
    // 方案后 P3: 带额度查列表 (pick=1) 看到读数剩 0, 不忙的移出待命池 (ctx.dispatch.recycle)
    if (mode === "new") for (const a of list) if (a.known && a.left === 0 && a.busyUntil <= now && attachedOf(a)) Object.assign(a, { marked: true, group: OUT_GROUP });
    const tried = new Set<string>();
    let pick = mode === "old" ? OLD_PICK(list, role, now) : byId.get(rankDispatch(list.map((a) => rowOf(a, now, true)))[0]?.agentId ?? "");
    let attempt = 0;
    while (pick && attempt < MAX_ATTEMPTS) {
      attempt++;
      tried.add(pick.agentId);
      if (pick.left > 0) break;
      // 上游 402: 现状被包成 502, 同一个原样再打一次; 方案后记号并移出待命池, 立刻换
      s.bounced402++;
      if (mode === "old") {
        if (attempt < MAX_ATTEMPTS) (s.bounced402++, attempt++);
        pick = attempt < MAX_ATTEMPTS ? OLD_NEXT(list, pick, tried, now) : undefined;
      } else {
        Object.assign(pick, { marked: true, known: true, group: OUT_GROUP });
        const out = (await failCore({ cause: "quota", attempt, candidates: candidatesOf(list.map((a) => rowOf(a, now, true)), rowOf(pick, now, true), tried) })) as { to?: string };
        pick = out.to ? byId.get(out.to.split("/").pop()!) : undefined;
      }
    }
    if (!pick || pick.left <= 0) { s.stuck++; continue; }
    s.dispatched++;
    if (attachedOf(pick)) s.reused++;
    else s.newAttach++;
    // 调度接入 (#906): 改成 职位-小名, 移到 AIOA使用中; 用掉额度, 用完后读数为 0
    Object.assign(pick, { name: `${role}-${pick.agentId}`, group: ATTACHED_GROUP, busyUntil: now + dur, left: Math.max(0, pick.left - cost), known: true });
  }
  const end = TASKS;
  const idle = list.filter((a) => attachedOf(a) && a.busyUntil <= end);
  // 已接入里空闲且真有额度的 (调度方能直接复用的), 已接入里空闲但额度用完的 (待命池里装空闲的)
  return { ...s, attached: list.filter(attachedOf).length, idleWithQuota: idle.filter((a) => a.left > 0).length, poolOut: idle.filter((a) => a.left === 0).length, reuseRate: s.dispatched ? s.reused / s.dispatched : 0 };}

const ROWS: Array<[string, keyof Result, (n: number) => string]> = [
  ["派成的任务", "dispatched", (n) => `${n} / ${TASKS}`],
  ["已接入数 (AIOA使用中)", "attached", String],
  ["已接入里空闲有额度数", "idleWithQuota", String],
  ["待命池里额度用完的个数", "poolOut", String],
  ["复用率 (派活落在已接入的 / 全部派活)", "reuseRate", (n) => `${(n * 100).toFixed(1)}%`],
  ["被 402 打回的次数", "bounced402", String],
  ["派活卡住次数", "stuck", String],
  ["新接入次数 (从 未使用 拉人)", "newAttach", String],
];

function svg(old: Result, now: Result): string {
  const bars: Array<[string, number, number, string]> = [["复用率 %", old.reuseRate * 100, now.reuseRate * 100, ""], ["被 402 打回", old.bounced402, now.bounced402, "次"], ["派活卡住", old.stuck, now.stuck, "次"], ["新接入", old.newAttach, now.newAttach, "次"], ["已接入数", old.attached, now.attached, "个"], ["已接入空闲有额度", old.idleWithQuota, now.idleWithQuota, "个"], ["待命池里用完的", old.poolOut, now.poolOut, "个"]];
  const W = 1180, H = 420, x0 = 60, base = 330, bw = 46, gap = 155, max = Math.max(...bars.flatMap((b) => [b[1], b[2]]), 1);
  const h = (v: number) => (v / max) * 240;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Noto Sans CJK SC, sans-serif" font-size="14"><rect width="100%" height="100%" fill="#fff"/>`, `<text x="${W / 2}" y="34" text-anchor="middle" font-size="18" fill="#1b2a4a">#1158 派活前后对比 (40 个同模型 Agent, ${TASKS} 个任务, seed ${SEED})</text>`];
  bars.forEach(([label, a, b], i) => {
    const x = x0 + i * gap;
    for (const [v, dx, c] of [[a, 0, "#b8c2d6"], [b, bw + 6, "#3b6fd8"]] as const) {
      out.push(`<rect x="${x + dx}" y="${base - h(v)}" width="${bw}" height="${h(v)}" fill="${c}"/>`, `<text x="${x + dx + bw / 2}" y="${base - h(v) - 6}" text-anchor="middle" fill="#1b2a4a">${Number.isInteger(v) ? v : v.toFixed(1)}</text>`);
    }
    out.push(`<text x="${x + bw + 3}" y="${base + 24}" text-anchor="middle" fill="#333">${label}</text>`);
  });
  out.push(`<line x1="40" y1="${base}" x2="${W - 40}" y2="${base}" stroke="#888"/>`, `<rect x="${W - 260}" y="${H - 44}" width="14" height="14" fill="#b8c2d6"/><text x="${W - 240}" y="${H - 32}">现状</text><rect x="${W - 170}" y="${H - 44}" width="14" height="14" fill="#3b6fd8"/><text x="${W - 150}" y="${H - 32}">方案后 (P1 到 P3)</text></svg>`);
  return out.join("\n");
}

void (async () => {
  const old = await run("old"), now = await run("new");
  if (process.argv.includes("--json")) console.log(JSON.stringify({ seed: SEED, tasks: TASKS, old, now }));
  else console.log(["| 指标 | 现状 | 方案后 |", "| --- | --- | --- |", ...ROWS.map(([t, k, f]) => `| ${t} | ${f(old[k])} | ${f(now[k])} |`)].join("\n"));
  const out = arg("--svg", "");
  if (out) writeFileSync(out, svg(old, now));
})();
