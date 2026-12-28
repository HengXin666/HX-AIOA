// hxaioa ctx context <群> (#2127): 装载群的共享上下文 (约束规章 skill), 学 Orca BOT 记忆: 第一次全文, 之后只打印增删行, 没变一行 "沿用"
// 接口见 protocol/src/v1/shared-context.ts (服务端 server/src/context/api.ts):
//   GET  /api/v1/ctx/context?room=&have=<上次的 sha>   have 等于当前 sha 时回 { same: true } 不带正文
//   POST /api/v1/ctx/context/ack { room, rev, sha, mode }  装载回执, 群文件 → 共享上下文 页上看得到谁装了哪一版
//   PUT  /api/v1/ctx/context { room, level, text, reason }  改群层 (--set <文件|->), 谁能改由服务端切点 context.write.allow 定
//   GET  /api/v1/ctx/context/skill?room=  导出成标准 skill 包 (#2191): --export <目录> 写到 <目录>/<skill 名>/, 任意 Agent 的 skills 目录都能装
// 本地缓存上一版正文在 $HXAIOA_HOME/context/, 增删行在本地做差, 服务端不为差异多读一次
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ApiError } from "./http.mjs";
import { PATH_CHAT_CONTEXT, PATH_CHAT_CONTEXT_ACK, PATH_CTX_CONTEXT, PATH_CTX_CONTEXT_ACK, PATH_CTX_CONTEXT_SKILL } from "./paths.gen.mjs";

const HINT = "用法: hxaioa ctx context <群> [--json] [--export <目录>] | ctx context <群> --set <文件|-> --reason <理由>";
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

// 触发包首部 "shared=v<版本>.<指纹> ..." (#2172, 协议 ctxSharedLine); json 包是 shared 字段
const STAMP = /^shared=v(\d+)\.([0-9a-f]{8})\b/m;

/** 触发包里的共享上下文戳, 没有 (群里没写过) 返回 null。 */
export function stampOf(pk) {
  if (typeof pk !== "string") return pk?.shared?.sha ? pk.shared : null;
  const m = STAMP.exec(pk);
  return m ? { rev: Number(m[1]), sha: m[2] } : null;
}

/** 两条路: 外接令牌按 ?room= (have 一致只回 same), 群密钥按群路由 (#2172, hxaioa next 用, 回整份生效版)。 */
export const ctxRoute = (call, cfg, room) => ({
  get: (have) => call(cfg, "GET", `${PATH_CTX_CONTEXT}?${new URLSearchParams({ room, ...(have ? { have } : {}) })}`),
  ack: (b) => call(cfg, "POST", PATH_CTX_CONTEXT_ACK, { room, ...b }),
});
export const chatRoute = (call, cfg, room) => {
  const base = PATH_CHAT_CONTEXT.replace("{channel}", encodeURIComponent(room));
  return {
    get: async (have) => {
      const v = await call(cfg, "GET", base);
      return v.sha && v.sha === have ? { rev: v.rev, sha: v.sha, same: true } : { rev: v.rev, sha: v.sha, same: false, text: v.text, sections: v.sections };
    },
    ack: (b) => call(cfg, "POST", PATH_CHAT_CONTEXT_ACK.replace("{channel}", encodeURIComponent(room)), b),
  };
};

/** 装载一次并回执, 返回 { r, mode, text, diff }; stamp (触发包带的戳) 与本地缓存同一版时不发请求, 直接沿用; quiet (收活自动装载) 时沿用不回执, 那一版早回执过。 */
export async function loadContext(route, room, profile, stamp, quiet = false) {
  const file = cacheFile(profile, room);
  const prev = readCache(file);
  if (stamp && prev?.sha === stamp.sha) return { r: { room, rev: prev.rev, sha: prev.sha, same: true }, mode: "same", text: prev.text, diff: { added: [], removed: [] } };
  const r = await route.get(prev?.sha);
  const mode = r.same ? "same" : prev?.text !== undefined && prev.sha ? "delta" : "full";
  const text = r.same ? prev.text : (r.text ?? "");
  const diff = mode === "delta" ? lineDiff(prev.text, text) : { added: [], removed: [] };
  if (!r.same) {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify({ sha: r.sha, rev: r.rev, text }), { mode: 0o600 });
  }
  if (r.sha && !(quiet && mode === "same")) await route.ack({ rev: r.rev, sha: r.sha, mode });
  return { r, mode, text, diff };
}

/** 收活时前置的那段 (ctx listen 与 next 共用); 群里没写过或装载出错返回空串, 不挡收活。 */
export async function contextPrefix(route, room, profile, stamp) {
  try {
    const { r, mode, text, diff } = await loadContext(route, room, profile, stamp, true);
    return r.sha ? contextText(room, { ...r, text }, mode, diff) : "";
  } catch (e) {
    // 旧服务端没有这个接口 (404) 当作没有共享上下文
    if (e.status === 404) return "";
    return `${room} 共享上下文没装上 (${e.message}), 动手前手动跑 hxaioa ctx context ${room}`;
  }
}

async function load(call, cfg, v, room, profile) {
  const { r, mode, text, diff } = await loadContext(ctxRoute(call, cfg, room), room, profile);
  out(v.json ? JSON.stringify({ ...r, mode, text, diff }, null, 2) : contextText(room, { ...r, text }, mode, diff));
}

const CONTEXT_MODE_TEXT = { full: "全量", delta: "增量", same: "沿用" };

/** 写 skill 包: 内容一样的文件不重写 (同一版导出逐字节相同), 返回写了哪些。 */
export function writeSkill(dir, bundle) {
  const root = join(dir, bundle.name);
  mkdirSync(root, { recursive: true });
  return bundle.files.flatMap((f) => {
    const p = join(root, f.path);
    if (existsSync(p) && readFileSync(p, "utf8") === f.text) return [];
    writeFileSync(p, f.text);
    return [f.path];
  });
}

/** --export: 先照常装载并回执 (方式按本地缓存判), 再取包落盘, 内容一样的文件不重写。 */
async function exportSkill(call, cfg, v, room, profile) {
  const { r, mode, diff } = await loadContext(ctxRoute(call, cfg, room), room, profile);
  const bundle = await call(cfg, "GET", `${PATH_CTX_CONTEXT_SKILL}?${new URLSearchParams({ room })}`);
  const wrote = writeSkill(v.export, bundle);
  const where = join(v.export, bundle.name);
  if (v.json) return out(JSON.stringify({ room, rev: r.rev, sha: r.sha, mode, dir: where, wrote, diff }, null, 2));
  const what = wrote.length ? `写了 ${wrote.join(", ")}` : "文件没变, 没重写";
  out(`${room} 共享上下文 v${r.rev} (${r.sha || "空"}) 导出到 ${where}: ${CONTEXT_MODE_TEXT[mode]}, ${what}`);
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
  if (v.set) return save(call, cfg, v, room);
  return v.export ? exportSkill(call, cfg, v, room, profile) : load(call, cfg, v, room, profile);
}

export const CONTEXT_USAGE = `  hxaioa ctx context <群>            装载群的共享上下文 (约束规章): 第一次全文, 之后只打印增删行, 没变打印 "沿用"; 装完自动回执
  hxaioa ctx context <群> --export <目录>  导出成标准 skill 包到 <目录>/aioa-ctx-<群>/ (SKILL.md 与 manifest.json), 放进 .claude/skills 等任意 Agent 的 skills 目录; 没变不重写, 装完回执
  hxaioa ctx context <群> --set <文件|-> --reason <理由>  改群层 (--level project|domain 改上层, 要有权限), 留修订记录`;
