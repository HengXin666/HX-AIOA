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

/** 登记表块里第一层的键 ("x.y": { 或 "x.y": ...): 只认两个空格缩进的行。 */
export function topKeys(block) {
  if (!block) return [];
  return [...block.matchAll(/^ {2}"([^"]+)"\s*:/gm)].map((m) => m[1]).filter((k) => POINT_ID.test(k));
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

export function aopMetrics(repo) {
  const notes = [];
  const contract = [...new Set([...topKeys(blockAfter(repo.code(AOP_FILE), "export const AOP_POINTS =")?.text), ...contractParts(repo)])];
  const grant = topKeys(blockAfter(repo.code(GRANT_FILE), "export type GrantPoints")?.text);
  const cliHits = repo.grep(repo.files("cli/src/"), /\bconst\s+POINT_\w+\s*=\s*"[a-z][\w.-]+"/);
  const cli = cliHits.map((h) => h.text.match(/"([^"]+)"/)[1]);
  if (!contract.length) notes.push(`aop: ${AOP_FILE} 里没读到 AOP_POINTS`);
  if (!grant.length) notes.push(`aop: ${GRANT_FILE} 里没读到 GrantPoints`);
  const all = new Set([...contract, ...grant, ...cli]);
  const missing = [...all].filter((p) => !contract.includes(p));
  const src = repo.files(SRC_DIRS);
  const runs = repo.grep(src, /\baop\.run\s*\(/);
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
      points: { value: all.size || null, how: "协议 AOP_POINTS 键 (含 aop-points-*.ts 拆出的块), 服务端 GrantPoints 键, CLI 的 POINT_* 常量取并集", contract: contract.length, server: grant.length, cli: cli.length },
      contracted: { value: all.size ? contract.length : null, ratio: all.size ? +(contract.length / all.size).toFixed(3) : null, how: "并集里在协议 AOP_POINTS 有契约 (subject/input/output/core) 的个数与比例", missing },
      runCalls: { value: runs.length, how: "server/protocol/web/cli 的 src 去注释后 aop.run( 的调用次数", items: runs.map(loc) },
      coreMigrated: core,
      ratchetDirect: ratchet,
    },
    notes,
  };
}
