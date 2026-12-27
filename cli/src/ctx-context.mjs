// hxaioa ctx context <群> (#2127): 装载群的共享上下文 (约束规章 skill), 学 Orca BOT 记忆: 第一次全文, 之后只打印增删行, 没变一行 "沿用"
// 接口见 protocol/src/v1/shared-context.ts (服务端 server/src/context/api.ts):
//   GET  /api/v1/ctx/context?room=&have=<上次的 sha>   have 等于当前 sha 时回 { same: true } 不带正文
//   POST /api/v1/ctx/context/ack { room, rev, sha, mode }  装载回执, 群文件 → 共享上下文 页上看得到谁装了哪一版
//   PUT  /api/v1/ctx/context { room, level, text, reason }  改群层 (--set <文件|->), 谁能改由服务端切点 context.write.allow 定
// 本地缓存上一版正文在 $HXAIOA_HOME/context/, 增删行在本地做差, 服务端不为差异多读一次
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ApiError } from "./http.mjs";
import { PATH_CTX_CONTEXT, PATH_CTX_CONTEXT_ACK } from "./paths.gen.mjs";

const HINT = "用法: hxaioa ctx context <群> [--json] | ctx context <群> --set <文件|-> --reason <理由>";
const DIR = join(process.env.HXAIOA_HOME || join(homedir(), ".hxaioa"), "context");
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const cacheFile = (profile, room) => join(DIR, `${encodeURIComponent(profile)}-${encodeURIComponent(room)}.json`);

function readCache(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** 增删行 (同协议 contextDiff, 按行多重集比, 空行不算)。 */
export function lineDiff(prev, next) {
  const count = (s) => {
    const m = new Map();
    for (const l of s.split("\n")) if (l.trim()) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const a = count(prev);
  const b = count(next);
  const minus = (x, y) => [...x].flatMap(([l, n]) => Array(Math.max(0, n - (y.get(l) ?? 0))).fill(l));
  return { added: minus(b, a), removed: minus(a, b) };
}

/** 打印给 Agent 读的那段: mode 是 full / delta / same。 */
export function contextText(room, r, mode, diff) {
  const head = `${room} 共享上下文 v${r.rev} (${r.sha || "空"})`;
  if (!r.sha) return `${head}: 本群还没有共享上下文`;
  if (mode === "same") return `${head}: 沿用, 没有变化`;
  if (mode === "delta") return [`${head}: 有更新, 按下面的增删行重载`, ...diff.added.map((l) => `+ ${l}`), ...diff.removed.map((l) => `- ${l}`)].join("\n");
  return `${head}: 全文 (照此执行, 每节出处见 --json)\n\n${r.text ?? ""}`;
}

async function load(call, cfg, v, room, profile) {
  const file = cacheFile(profile, room);
  const prev = readCache(file);
  const q = new URLSearchParams({ room, ...(prev?.sha ? { have: prev.sha } : {}) });
  const r = await call(cfg, "GET", `${PATH_CTX_CONTEXT}?${q}`);
  const mode = r.same ? "same" : prev?.text !== undefined && prev.sha ? "delta" : "full";
  const text = r.same ? prev.text : (r.text ?? "");
  const diff = mode === "delta" ? lineDiff(prev.text, text) : { added: [], removed: [] };
  if (!r.same) {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ sha: r.sha, rev: r.rev, text }), { mode: 0o600 });
  }
  if (r.sha) await call(cfg, "POST", PATH_CTX_CONTEXT_ACK, { room, rev: r.rev, sha: r.sha, mode });
  out(v.json ? JSON.stringify({ ...r, mode, text, diff }, null, 2) : contextText(room, { ...r, text }, mode, diff));
}

async function save(call, cfg, v, room) {
  if (!v.reason) throw new ApiError(0, `改共享上下文要写 --reason\n${HINT}`);
  const text = v.set === "-" ? readFileSync(0, "utf8") : readFileSync(v.set, "utf8");
  const r = await call(cfg, "PUT", PATH_CTX_CONTEXT, { room, level: v.level || "room", text, reason: v.reason });
  if (v.json) return out(JSON.stringify(r, null, 2));
  out(r.changed ? `已保存 ${room} 共享上下文 第 ${r.revision.rev} 版 (+${r.revision.added} -${r.revision.removed}), 生效 v${r.rev} (${r.sha})` : `${room} 共享上下文没有变化, 没写新版`);
}

export async function context(call, cfg, v, [room], profile) {
  if (!room) throw new ApiError(0, `缺少 群\n${HINT}`);
  return v.set ? save(call, cfg, v, room) : load(call, cfg, v, room, profile);
}

export const CONTEXT_USAGE = `  hxaioa ctx context <群>            装载群的共享上下文 (约束规章): 第一次全文, 之后只打印增删行, 没变打印 "沿用"; 装完自动回执
  hxaioa ctx context <群> --set <文件|-> --reason <理由>  改群层 (--level project|domain 改上层, 要有权限), 留修订记录`;
