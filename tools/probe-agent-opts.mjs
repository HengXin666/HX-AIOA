// 新会话前的模型 / 推理强度 / 权限模式: ACP 只在 session/new 之后公布, 按实例记住最近一次 (t3code 同样缓存),
// 没记过就起一次轻量探测 (initialize + session/new 后即结束进程); 另有目录浏览给新会话选项目
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AcpProc } from "./probe-agent-acp.mjs";
import { readJson, writeJson } from "./probe-agent-store.mjs";
import { M, CLIENT_INFO, INIT_TIMEOUT_MS, NEW_TIMEOUT_MS } from "./probe-agent-const.mjs";

const FILE = "instance-opts.json";
const PROTOCOL_VERSION = 1;
const CAPS = { fs: { readTextFile: false, writeTextFile: false }, terminal: false };
const DIRS_MAX = 300;
const HOME = "~";

const pickOpts = (res) => ({
  ...(Array.isArray(res?.configOptions) ? { configOptions: res.configOptions } : {}),
  ...(res?.modes ? { modes: res.modes } : {}),
  ...(res?.models ? { models: res.models } : {}),
});

export function createOpts(home) {
  const file = path.join(home, FILE);
  const cache = readJson(file, {});
  const inflight = new Map();

  function remember(instId, res) {
    const o = pickOpts(res);
    if (!Object.keys(o).length) return;
    cache[instId] = { ...o, at: Date.now() };
    writeJson(file, cache);
  }

  async function probe(inst) {
    const proc = new AcpProc({ cmd: inst.cmd, args: inst.args, env: inst.env, cwd: os.homedir(), onRecord: () => {} });
    proc.on("message", () => {});
    try {
      await proc.request(M.init, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: CAPS, clientInfo: CLIENT_INFO }, INIT_TIMEOUT_MS);
      const res = await proc.request(M.newSession, { cwd: os.homedir(), mcpServers: [] }, NEW_TIMEOUT_MS);
      remember(inst.id, res);
      return cache[inst.id] ?? {};
    } catch (e) {
      const tail = proc.stderr?.trim().split("\n").slice(-2).join(" ");
      throw new Error(`${e?.message ?? e}${tail ? ` (${tail})` : ""}`);
    } finally {
      proc.kill();
    }
  }

  // 已有缓存直接回, refresh 时重新探测; 同一实例同时只探一次
  async function get(inst, refresh = false) {
    if (cache[inst.id] && !refresh) return cache[inst.id];
    if (!inflight.has(inst.id)) inflight.set(inst.id, probe(inst).finally(() => inflight.delete(inst.id)));
    return inflight.get(inst.id);
  }

  // 只读缓存, 不起探测进程 (编排给主 Agent 列可选模型用)
  return { remember, get, cached: (id) => cache[id] };
}

// 列一层子目录: 给新会话的目录选择器用 (已配对设备本来就能让 Agent 在任意目录干活)
export function listDirs(p) {
  let dir = String(p ?? "").trim() || HOME;
  if (dir === HOME || dir.startsWith(`${HOME}/`)) dir = path.join(os.homedir(), dir.slice(1));
  if (!path.isAbsolute(dir)) throw new Error(`要绝对路径: ${p}`);
  dir = path.resolve(dir);
  const dirs = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (dirs.length >= DIRS_MAX) break;
    if (d.isDirectory() || (d.isSymbolicLink() && fs.statSync(path.join(dir, d.name), { throwIfNoEntry: false })?.isDirectory())) dirs.push(d.name);
  }
  dirs.sort((a, b) => Number(a.startsWith(".")) - Number(b.startsWith(".")) || a.localeCompare(b));
  const parent = path.dirname(dir);
  return { path: dir, home: os.homedir(), ...(parent !== dir ? { parent } : {}), dirs, git: fs.existsSync(path.join(dir, ".git")) };
}
