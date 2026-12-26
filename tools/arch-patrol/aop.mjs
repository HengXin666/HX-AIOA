// 巡检项 1 的切面指标: 切点总数, 带协议契约的比例, aop.run 调用, 设计核心切点迁了几个, 棘轮直调总数
import { blockAfter, loc } from "./repo.mjs";

const AOP_FILE = "protocol/src/v1/aop.ts";
// 登记表按域拆在 aop-points-*.ts (#1168), 每个文件一块 export const AOP_POINTS_<域>
const AOP_PART = /^protocol\/src\/v1\/aop-points-[\w-]+\.ts$/;
const GRANT_FILE = "server/src/ctx/grant-points.ts";
const DESIGN = "docs/design/aop.md";
const RATCHET = "tools/aop-ratchet.json";
const SRC_DIRS = ["server/src/", "protocol/src/", "client/web/src/", "cli/src/"];
const POINT_ID = /^[a-z][\w-]*(?:\.[\w-]+)+$/;
// op 的模板切点 (#1168 第 2 块): 契约键 op.*.<段> 在 aop-points-op.ts 的 AOP_OP_POINTS, 服务端 GrantPoints 用模板索引 [x: AopOpPoint]
const OP_FILE = "protocol/src/v1/aop-points-op.ts";
const OP_KEY = /^op\.\*\.[\w-]+$/;
const OP_SIG = /^ {2}\[\w+:\s*AopOpPoint\]\s*:/m;

/** 登记表块里第一层的键 ("x.y": { 或 "x.y": ...): 只认两个空格缩进的行。 */
export function topKeys(block) {
  if (!block) return [];
  return [...block.matchAll(/^ {2}"([^"]+)"\s*:/gm)].map((m) => m[1]).filter((k) => POINT_ID.test(k));
}

/** GrantPoints 的全部键: 本块第一层的键, 加并进来的具名类型 (`export type GrantPoints = TurnPoints & EvPoints & {`, 按 import 找定义文件) 的第一层键 (#1599)。code 按仓库相对路径读源码。 */
export function grantKeys(code, from = GRANT_FILE) {
  const src = code(from);
  const head = src.match(/export type GrantPoints\s*=\s*([^{]*)\{/)?.[1] ?? "";
  const merged = [...head.matchAll(/(\w+)\s*&/g)].flatMap(([, name]) => {
    const spec = src.match(new RegExp(`import type \\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*"(\\.{1,2}/[^"]+)"`))?.[1];
    if (!spec) return [];
    const parts = from.split("/").slice(0, -1);
    for (const seg of spec.split("/")) seg === ".." ? parts.pop() : seg !== "." && parts.push(seg);
    return topKeys(blockAfter(code(`${parts.join("/")}.ts`), `export type ${name}`)?.text);
  });
  return [...topKeys(blockAfter(src, "export type GrantPoints")?.text), ...merged];
}

/** 设计第 4 节表里 "期" 为 P1-P4 的切点, 加第 8 节 P1-P4 行里的 UI 切点 (ui.*)。 */
export function corePoints(md) {
  const sec = (n) => md.split(/^## /m).find((s) => s.startsWith(`${n}.`)) ?? "";
  const ids = new Set();
  for (const row of sec(4).split("\n").filter((l) => l.startsWith("| `"))) {
    const cells = row.split("|").map((c) => c.trim());
    if (/^P[1-4]$/.test(cells[cells.length - 2] ?? "")) for (const m of cells[1].matchAll(/`([^`]+)`/g)) if (POINT_ID.test(m[1])) ids.add(m[1]);
  }
  for (const row of sec(8).split("\n").filter((l) => /^\| P[1-4] \|/.test(l))) {
    for (const m of row.matchAll(/`(ui\.[\w.-]+)`/g)) if (POINT_ID.test(m[1])) ids.add(m[1]);
  }
  return [...ids];
}

/** 拆出去的登记表块里的键: aop-points-*.ts 每个 export const AOP_POINTS_<域> 块。 */
export function contractParts(repo) {
  return repo
    .files("protocol/src/v1/")
    .filter((f) => AOP_PART.test(f))
    .flatMap((f) => {
      const src = repo.code(f);
      return [...src.matchAll(/export const (AOP_POINTS_\w+)\s*=/g)].flatMap((m) => topKeys(blockAfter(src, m[0])?.text));
    });
}

/** 模板切点: 协议 AOP_OP_POINTS 的键 (op.*.<段>), 与服务端 GrantPoints 有没有 [x: AopOpPoint] 模板索引。 */
export function opPoints(repo) {
  const block = repo.has(OP_FILE) ? blockAfter(repo.code(OP_FILE), "export const AOP_OP_POINTS =")?.text : "";
  const keys = [...(block ?? "").matchAll(/^ {2}"([^"]+)"\s*:/gm)].map((m) => m[1]).filter((k) => OP_KEY.test(k));
  return { keys, server: OP_SIG.test(blockAfter(repo.code(GRANT_FILE), "export type GrantPoints")?.text ?? "") };
}

export function aopMetrics(repo) {
  const notes = [];
  const op = opPoints(repo);
  const contract = [...new Set([...topKeys(blockAfter(repo.code(AOP_FILE), "export const AOP_POINTS =")?.text), ...contractParts(repo), ...op.keys])];
  // 服务端有模板索引却没有契约时记一个 op.*.? 缺口
  const grant = [...grantKeys((f) => repo.code(f)), ...(op.server ? (op.keys.length ? op.keys : ["op.*.?"]) : [])];
  const cliHits = repo.grep(repo.files("cli/src/"), /\bconst\s+POINT_\w+\s*=\s*"[a-z][\w.-]+"/);
  const cli = cliHits.map((h) => h.text.match(/"([^"]+)"/)[1]);
  if (!contract.length) notes.push(`aop: ${AOP_FILE} 里没读到 AOP_POINTS`);
  if (!grant.length) notes.push(`aop: ${GRANT_FILE} 里没读到 GrantPoints`);
  const all = new Set([...contract, ...grant, ...cli]);
  const missing = [...all].filter((p) => !contract.includes(p));
  const src = repo.files(SRC_DIRS);
  const runs = repo.grep(src, /\baop\.run(?:Sync)?\s*\(/);
  let core = null;
  if (repo.has(DESIGN)) {
    const ids = corePoints(repo.read(DESIGN));
    const inCode = (id) => src.some((f) => repo.code(f).includes(`"${id}"`));
    const done = ids.filter(inCode);
    core = { value: done.length, total: ids.length, how: "docs/design/aop.md 第 4 节表里 期 为 P1-P4 的切点加第 8 节 P1-P4 的 ui.* 切点, 去注释后在 src 里以字符串 \"<id>\" 出现的算已迁", items: done, todo: ids.filter((i) => !done.includes(i)) };
  } else notes.push(`aop.coreMigrated: 没有 ${DESIGN}`);
  let ratchet = null;
  try {
    const r = JSON.parse(repo.read(RATCHET));
    const per = Object.entries(r.calls ?? {}).map(([k, v]) => [k, Object.values(v).reduce((a, b) => a + b, 0)]);
    const total = per.reduce((a, [, n]) => a + n, 0);
    const reg = Object.values(r.registered ?? {});
    ratchet = {
      value: total,
      how: "tools/aop-ratchet.json 的 calls 里每个名字每个文件的次数相加",
      names: per.length,
      top: per.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${n}`),
      registered: reg.length,
      registeredHard: reg.filter((w) => String(w).startsWith("写死:")).length,
      raise: Object.values(r.raise ?? {}).reduce((a, v) => a + Object.keys(v).length, 0),
    };
  } catch (e) {
    notes.push(`aop.ratchetDirect: 读不了 ${RATCHET} (${e.message})`);
  }
  return {
    metrics: {
      points: { value: all.size || null, how: "协议 AOP_POINTS 键 (含 aop-points-*.ts 拆出的块) 与 op 模板切点 AOP_OP_POINTS (op.*.<段>), 服务端 GrantPoints 键 (模板索引 [x: AopOpPoint] 记成 op.*.<段>), CLI 的 POINT_* 常量取并集", contract: contract.length, server: grant.length, cli: cli.length },
      contracted: { value: all.size ? contract.length : null, ratio: all.size ? +(contract.length / all.size).toFixed(3) : null, how: "并集里在协议 AOP_POINTS 有契约 (subject/input/output/core) 的个数与比例", missing },
      runCalls: { value: runs.length, how: "server/protocol/web/cli 的 src 去注释后 aop.run( 与同步切点 aop.runSync( 的调用次数", items: runs.map(loc) },
      coreMigrated: core,
      ratchetDirect: ratchet,
    },
    notes,
  };
}
