// hx 方法里的 git 与文件: 都限定在会话 cwd 下
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insideCwd } from "./probe-agent-acp.mjs";
import { DIFF_MAX, FS_READ_MAX, SKIP_DIRS, TREE_MAX } from "./probe-agent-const.mjs";

const UTF8 = "utf8";
const CACHED = "--cached";
const Z = "-z";
const SEP = "--";
const DIFF = "diff";

const GIT = "git";
const GIT_TIMEOUT_MS = 15_000;
const NUL = "\0";

function git(cwd, args, max = DIFF_MAX * 2) {
  return new Promise((resolve, reject) => {
    execFile(GIT, args, { cwd, maxBuffer: max, timeout: GIT_TIMEOUT_MS, encoding: UTF8 }, (err, out, errOut) => {
      if (err && !(err.code === 1 && out)) return reject(new Error((errOut || err.message).trim()));
      resolve(out);
    });
  });
}

export async function gitBranch(cwd) {
  try {
    return (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim() || undefined;
  } catch {
    return undefined;
  }
}

function numstat(out, map) {
  const parts = out.split(NUL);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    const [add, del, file] = p.split("\t");
    // 改名时路径为空, 后面跟着 旧路径 新路径 两段
    const name = file || parts[(i += 2)];
    const cur = map.get(name) ?? { add: 0, del: 0 };
    cur.add += Number(add) || 0;
    cur.del += Number(del) || 0;
    map.set(name, cur);
  }
}

export async function gitStatus(cwd) {
  const out = await git(cwd, ["status", "--porcelain=v1", "-b", Z]);
  const parts = out.split(NUL);
  let branch;
  let track = {};
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (p.startsWith("## ")) {
      branch = p.slice(3).split("...")[0];
      track = tracking(p);
      continue;
    }
    const f = { path: p.slice(3), x: p[0], y: p[1], add: 0, del: 0 };
    if (p[0] === "R" || p[0] === "C") f.from = parts[++i];
    files.push(f);
  }
  const stat = new Map();
  numstat(await git(cwd, [DIFF, "--numstat", Z]).catch(() => ""), stat);
  numstat(await git(cwd, [DIFF, CACHED, "--numstat", Z]).catch(() => ""), stat);
  for (const f of files) Object.assign(f, stat.get(f.path) ?? {});
  // 远端个数: 0 时网页禁用推送 / 建 PR 并写明 "没有远端"
  const remotes = (await git(cwd, ["remote"]).catch(() => "")).split("\n").filter(Boolean).length;
  return { branch, ...track, remotes, files };
}

// "## main...origin/main [ahead 1, behind 2]": 上游与领先 / 落后的提交数 (t3code 用它决定推送 / 拉取能不能点)
function tracking(head) {
  const m = /^## (\S+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(head);
  const ahead = Number(/ahead (\d+)/.exec(m?.[3] ?? "")?.[1] ?? 0);
  const behind = Number(/behind (\d+)/.exec(m?.[3] ?? "")?.[1] ?? 0);
  return { ...(m?.[2] ? { upstream: m[2] } : {}), ahead, behind };
}

export async function gitDiff(cwd, p = {}) {
  let out;
  if (p.path) {
    const file = path.relative(fs.realpathSync(cwd), insideCwd(cwd, p.path));
    const tracked = await git(cwd, ["ls-files", SEP, file]).catch(() => "");
    out = tracked.trim() || p.staged
      ? await git(cwd, [DIFF, ...(p.staged ? [CACHED] : []), SEP, file])
      : await git(cwd, [DIFF, "--no-index", SEP, os.devNull, file]).catch((e) => e.message);
  } else {
    out = await git(cwd, [DIFF, ...(p.staged ? [CACHED] : [])]);
  }
  const truncated = Buffer.byteLength(out) > DIFF_MAX;
  return { diff: truncated ? Buffer.from(out).subarray(0, DIFF_MAX).toString(UTF8) : out, ...(truncated ? { truncated } : {}) };
}

export function fsTree(cwd, p) {
  const dir = insideCwd(cwd, p ?? ".");
  const entries = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(d.name)) continue;
    if (entries.length >= TREE_MAX) break;
    let size = 0;
    const isDir = d.isDirectory();
    if (!isDir) {
      try {
        size = fs.statSync(path.join(dir, d.name)).size;
      } catch {}
    }
    entries.push({ name: d.name, dir: isDir, size });
  }
  entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  return { entries };
}

export function fsRead(cwd, p) {
  const file = insideCwd(cwd, p);
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(Math.min(size, FS_READ_MAX));
  try {
    fs.readSync(fd, buf, 0, buf.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (buf.includes(0)) return { text: "", truncated: false, binary: true, size };
  return { text: buf.toString(UTF8), truncated: size > FS_READ_MAX, size };
}

// hx usage/summary { period }: 本机 magpie 网关 (https://github.com/yetone/magpie) 的用量汇总, 只读 GET, 不碰它的配置 (#183)
// 地址默认 127.0.0.1:3425, 可用 AIOA_MAGPIE_URL 改; 连不上返回 { source: null, err }, 页面据此提示
const MAGPIE_URL = process.env.AIOA_MAGPIE_URL || "http://127.0.0.1:3425";
const USAGE_PERIODS = new Set(["today", "week", "month", "all"]);
const USAGE_TIMEOUT_MS = 8000;
const USAGE_TOP = 20;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const tok = (r) => ({ calls: num(r.calls), errors: num(r.errors), input: num(r.input), output: num(r.output), cacheRead: num(r.cache_read), cacheWrite: num(r.cache_write), reasoning: num(r.reasoning), cost: num(r.cost) });
const top = (list, pick) => (Array.isArray(list) ? list : []).map((r) => ({ ...pick(r), ...tok(r) })).sort((a, b) => b.input + b.output - (a.input + a.output)).slice(0, USAGE_TOP);

const magpieGet = async (p) => {
  const res = await fetch(`${MAGPIE_URL}${p}`, { signal: AbortSignal.timeout(USAGE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
const magpieErr = (e) => `连不上 magpie (${MAGPIE_URL}): ${e.message}`;
// magpie /v1/magpie/quotas 的 data: 各订阅 / key 的余量, used 为已用百分比
const quotasOf = (q) =>
  (Array.isArray(q?.data) ? q.data : []).map((a) => ({
    provider: String(a.provider ?? ""),
    name: String(a.name ?? a.provider ?? ""),
    plan: typeof a.plan === "string" ? a.plan : undefined,
    user: typeof a.user === "string" ? a.user : undefined,
    windows: (Array.isArray(a.windows) ? a.windows : []).map((w) => ({ name: String(w.name ?? ""), display: typeof w.display === "string" ? w.display : undefined, used: num(w.used), resetsAt: typeof w.resetsAt === "string" ? w.resetsAt : undefined })),
  }));

// hx usage/quotas: 输入框旁的额度标签只要余量, 不拉整段用量 (t3code ComposerUsageLimits)
export async function usageQuotas() {
  try {
    return { source: "magpie", quotas: quotasOf(await magpieGet("/v1/magpie/quotas")) };
  } catch (e) {
    return { source: null, quotas: [], err: magpieErr(e) };
  }
}

export async function usageSummary(p = {}) {
  const period = USAGE_PERIODS.has(p.period) ? p.period : "today";
  const get = magpieGet;
  let d;
  let q;
  try {
    [d, q] = await Promise.all([get(`/v1/magpie/usage?period=${period}`), get("/v1/magpie/quotas").catch(() => null)]);
  } catch (e) {
    return { source: null, period, err: magpieErr(e) };
  }
  return {
    source: "magpie",
    period,
    since: typeof d.since === "string" ? d.since : undefined,
    ...tok(d),
    ttftMs: num(d.timed) ? num(d.ttft_ms) / num(d.timed) : undefined,
    bucket: d.bucket,
    series: (Array.isArray(d.series) ? d.series : []).map((r) => ({ label: String(r.label ?? ""), ...tok(r) })),
    agents: top(d.agents, (r) => ({ id: String(r.id ?? "") })),
    models: top(d.models, (r) => ({ id: String(r.id ?? ""), provider: r.provider, model: r.model })),
    sessions: num(d.sessionCount),
    retried: num(d.retried),
    canceled: num(d.canceled),
    // 生成速度: magpie 记下的解码 token / 解码毫秒
    decodeTps: num(d.decode_ms) ? (num(d.decode_out) / num(d.decode_ms)) * 1000 : undefined,
    // 上行字节: 总数与其中 system prompt, 工具定义, 图片各占多少
    upload: { total: num(d.up_bytes), system: num(d.up_system), tools: num(d.up_tools), images: num(d.up_images), down: num(d.down_bytes) },
    accounts: top(d.accounts, (r) => ({ id: String(r.id ?? ""), provider: r.provider })),
    providerKeys: top(d.providerKeys, (r) => ({ id: String(r.id ?? ""), provider: r.provider })),
    recent: (Array.isArray(d.sessions) ? d.sessions : []).slice(0, USAGE_TOP).map((r) => ({ id: String(r.id ?? ""), agent: typeof r.agent === "string" ? r.agent : undefined, last: typeof r.last === "string" ? r.last : typeof r.time === "string" ? r.time : undefined, ...tok(r) })),
    // 各订阅 / key 的余量 (magpie /v1/magpie/quotas), 页面顶上一排卡片
    quotas: quotasOf(q),
  };
}

// hx agent/subthread { sid, callId }: Claude Code 子智能体内部做了什么 (#179). ACP 适配器只转交回结果, 不转子智能体的步骤;
// Claude Code 自己把子智能体记在 ~/.claude/projects/<cwd 转写>/<会话 id>/subagents/agent-*.jsonl, .meta.json 的 toolUseId 就是派它的调用。只读
const SUB_TEXT_MAX = 20000;
const clip = (s) => (typeof s === "string" && s.length > SUB_TEXT_MAX ? `${s.slice(0, SUB_TEXT_MAX)}\n…` : s);
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b?.type === "text" ? b.text : "")).join("\n") : "");

export function subThread(info, callId) {
  const proj = path.join(os.homedir(), ".claude", "projects", String(info.cwd ?? "").replace(/[^a-zA-Z0-9]/g, "-"), String(info.acpSid ?? ""), "subagents");
  let files = [];
  try {
    files = fs.readdirSync(proj).filter((f) => f.endsWith(".meta.json"));
  } catch {
    return { found: false };
  }
  for (const f of files) {
    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(path.join(proj, f), "utf8"));
    } catch {
      continue;
    }
    if (meta.toolUseId !== callId) continue;
    const parts = [];
    const tools = new Map();
    let task;
    const lines = fs.readFileSync(path.join(proj, f.replace(/\.meta\.json$/, ".jsonl")), "utf8").split("\n");
    for (const line of lines) {
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      const at = Date.parse(e.timestamp ?? "") || undefined;
      const c = e.message?.content;
      if (e.type === "user" && typeof c === "string") {
        if (!task && !c.startsWith("<")) task = c;
        continue;
      }
      if (!Array.isArray(c)) continue;
      for (const b of c) {
        if (e.type === "assistant" && b.type === "text" && b.text?.trim()) parts.push({ type: "text", id: `${e.uuid}:t${parts.length}`, text: clip(b.text) });
        else if (e.type === "assistant" && b.type === "thinking" && b.thinking?.trim()) parts.push({ type: "reasoning", id: `${e.uuid}:r${parts.length}`, text: clip(b.thinking), startedAt: at });
        else if (e.type === "assistant" && b.type === "tool_use") {
          const call = { id: b.id, name: b.name, args: b.input ?? {}, status: "running", startedAt: at };
          tools.set(b.id, call);
          parts.push({ type: "tool", id: `sub:${b.id}`, call });
        } else if (e.type === "user" && b.type === "tool_result" && tools.has(b.tool_use_id)) {
          const call = tools.get(b.tool_use_id);
          call.status = b.is_error ? "error" : "success";
          call.output = clip(textOf(b.content));
          call.endedAt = at;
        }
      }
    }
    return { found: true, agentType: meta.agentType, description: meta.description, model: meta.model, finished: meta.finished === true, task: clip(task), parts };
  }
  return { found: false };
}
