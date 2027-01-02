import { CR_CONTEXTS, CR_FINDING_STATUSES, CR_HINTS, CR_ROUND_KINDS, CR_ROUND_STATES, CR_RUN_STATES, CR_SEVERITIES, CR_SIDES, CR_VERDICTS } from "@hx-aioa/protocol";

// 评审插件自己的 D1 (REVIEW_DB) 的 4 张表, 不与主库或别的插件库共用
export const REPO_T = "cr_repo";
export const RUN_T = "cr_run";
export const ROUND_T = "cr_round";
export const FINDING_T = "cr_finding";

const oneOf = (col: string, vals: readonly string[]) => `CHECK ("${col}" IN (${vals.map((v) => `'${v}'`).join(", ")}))`;
const RUN_PK = "uid TEXT NOT NULL, repo TEXT NOT NULL, number INTEGER NOT NULL";

// 主键即表 (WITHOUT ROWID), 都以 uid 开头; 枚举列带 CHECK, 坏值让整批事务失败而不是悄悄入库
export const REVIEW_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ${REPO_T} (uid TEXT NOT NULL, repo TEXT NOT NULL, enabled INTEGER NOT NULL, context TEXT NOT NULL ${oneOf("context", CR_CONTEXTS)}, rounds INTEGER NOT NULL, pool TEXT NOT NULL, notes TEXT NOT NULL, ignore TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (uid, repo)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS ${RUN_T} (${RUN_PK}, state TEXT NOT NULL ${oneOf("state", CR_RUN_STATES)}, head TEXT NOT NULL, base TEXT NOT NULL, reviewed TEXT NOT NULL, round INTEGER NOT NULL, replies INTEGER NOT NULL, misses INTEGER NOT NULL, due INTEGER NOT NULL, verdict TEXT NOT NULL ${oneOf("verdict", CR_VERDICTS)}, summary TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (uid, repo, number)) WITHOUT ROWID`,
  // 闹钟到点按 (state, due) 取到期的 run; 界面按账号倒序翻页
  `CREATE INDEX IF NOT EXISTS ${RUN_T}_due ON ${RUN_T} (state, due)`,
  `CREATE INDEX IF NOT EXISTS ${RUN_T}_uid ON ${RUN_T} (uid, updated)`,
  `CREATE TABLE IF NOT EXISTS ${ROUND_T} (${RUN_PK}, n TEXT NOT NULL, kind TEXT NOT NULL ${oneOf("kind", CR_ROUND_KINDS)}, head TEXT NOT NULL, prev TEXT NOT NULL, base TEXT NOT NULL, mode TEXT NOT NULL ${oneOf("mode", CR_CONTEXTS)}, state TEXT NOT NULL ${oneOf("state", CR_ROUND_STATES)}, "grant" TEXT NOT NULL, gateway TEXT NOT NULL, account TEXT NOT NULL, project TEXT NOT NULL, tries INTEGER NOT NULL, review TEXT NOT NULL, meta TEXT, at INTEGER NOT NULL, done INTEGER NOT NULL, PRIMARY KEY (uid, repo, number, n)) WITHOUT ROWID`,
  // 每个 CLI 动作按令牌认轮, 超时扫描按状态取
  `CREATE INDEX IF NOT EXISTS ${ROUND_T}_grant ON ${ROUND_T} ("grant")`,
  `CREATE INDEX IF NOT EXISTS ${ROUND_T}_state ON ${ROUND_T} (state)`,
  // 界面总览取最近几轮
  `CREATE INDEX IF NOT EXISTS ${ROUND_T}_uid ON ${ROUND_T} (uid, at)`,
  `CREATE TABLE IF NOT EXISTS ${FINDING_T} (${RUN_PK}, fp TEXT NOT NULL, track TEXT NOT NULL, path TEXT NOT NULL, line INTEGER NOT NULL, side TEXT NOT NULL ${oneOf("side", CR_SIDES)}, "window" TEXT NOT NULL, severity TEXT NOT NULL ${oneOf("severity", CR_SEVERITIES)}, title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL ${oneOf("status", CR_FINDING_STATUSES)}, first INTEGER NOT NULL, last INTEGER NOT NULL, thread TEXT NOT NULL, root INTEGER NOT NULL, url TEXT NOT NULL, seen INTEGER NOT NULL, ours INTEGER NOT NULL, hint TEXT NOT NULL ${oneOf("hint", CR_HINTS)}, reason TEXT NOT NULL, reopened INTEGER NOT NULL, PRIMARY KEY (uid, repo, number, fp)) WITHOUT ROWID`,
];
