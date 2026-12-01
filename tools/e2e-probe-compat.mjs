#!/usr/bin/env node
// 探针版本兼容性 (#126): 每个认远程更新的旧版探针, 用它自己的更新逻辑升到当前版本, 必须成功。
// 旧版文件取 git 历史里 PROBE_VERSION 变过的提交 (要 fetch-depth: 0); 服务端用本地 HTTP 模拟, 发的文件与部署时
// tools/probe-files.mjs copy 的完全一样, 不在清单里的给 404。三种安装各跑一遍: 只有指标, 开终端, 开 Agent。
// 每次检查: 旧更新器下载 + 自检 + 换上都成功; probe.mjs 已是当前版本; 当前清单的文件都在; 新版自检能过; 只有指标的再真起一次, 能正常退出。
// 用法: node tools/e2e-probe-compat.mjs [最多几个旧版, 默认 6]
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { probeFiles, problems } from "./probe-files.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const UA = "probe-compat";
const MAX = Number(process.argv[2]) || 6;
const COMBOS = [
  { name: "只有指标", shell: false, agent: false },
  { name: "开终端", shell: true, agent: false },
  { name: "开 Agent", shell: true, agent: true },
];
const RUN_MS = 2500;
let pass = 0;
let fail = 0;

const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
const show = (sha, path) => {
  try {
    return execFileSync("git", ["show", `${sha}:${path}`], { cwd: ROOT, maxBuffer: 64 << 20 });
  } catch {
    return null;
  }
};
const pvOf = (src) => Number(/const PROBE_VERSION = (\d+)/.exec(src)?.[1] ?? NaN);
const ok = (cond, msg) => (cond ? (pass++, console.log(`通过: ${msg}`)) : (fail++, console.error(`失败: ${msg}`)));

function serve(get) {
  const server = createServer((req, res) => {
    const body = get((req.url ?? "/").slice(1).split("?")[0]);
    if (body == null) return void res.writeHead(404).end("not found");
    res.writeHead(200).end(body);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

// 当前版本的服务端: install.sh / install.ps1 加清单里的文件 (与部署一致)
const current = readFileSync(join(ROOT, "tools/probe.mjs"), "utf8");
const proto = pvOf(readFileSync(join(ROOT, "protocol/src/index.ts"), "utf8").replace("export const PROBE_VERSION", "const PROBE_VERSION"));
ok(proto === pvOf(current), `探针版本与 protocol 一致: v${pvOf(current)}`);
const bad = problems();
ok(bad.length === 0, `当前探针清单完整${bad.length ? `: ${bad.join("; ")}` : ""}`);
const served = new Set(probeFiles());
const fresh = await serve((f) => {
  if (f === "install.sh" || f === "install.ps1") return readFileSync(join(ROOT, "server/public", f));
  return served.has(f) ? readFileSync(join(ROOT, "tools", f)) : null;
});
const nowUpd = await import(pathToFileURL(join(ROOT, "tools/probe-update.mjs")).href);

// 旧版: PROBE_VERSION 每个取值最后一次提交, 且那时已有 stageAndSwap (远程更新从这里开始)
const seen = new Set();
const olds = [];
for (const sha of git("log", "--format=%H", "-G", "const PROBE_VERSION = ", "--", "tools/probe.mjs").split("\n").filter(Boolean)) {
  const src = show(sha, "tools/probe.mjs")?.toString("utf8") ?? "";
  const pv = pvOf(src);
  if (!(pv < pvOf(current)) || seen.has(pv)) continue;
  seen.add(pv);
  if (!/export async function stageAndSwap/.test(show(sha, "tools/probe-update.mjs")?.toString("utf8") ?? "")) continue;
  olds.push({ sha, pv });
  if (olds.length >= MAX) break;
}
ok(olds.length > 0, `找到 ${olds.length} 个旧版: ${olds.map((o) => `v${o.pv}`).join(" ")}`);

function selftest(dir, c) {
  const env = { ...process.env, AIOA_SELFTEST: "1", AIOA_SHELL: c.shell ? "1" : "0", AIOA_AGENT: c.agent ? "1" : "0" };
  return spawnSync(process.execPath, [join(dir, "probe.mjs")], { cwd: dir, env, timeout: 30_000, encoding: "utf8" });
}

// 新版真起一次 (服务端不可达): 不崩, 收到 SIGTERM 正常退出
function boot(dir) {
  return new Promise((done) => {
    const env = { ...process.env, AIOA_SERVER: "http://127.0.0.1:9", AIOA_TOKEN: "x", AIOA_SUPERVISED: "1", AIOA_SHELL: "0", AIOA_AGENT: "0" };
    const child = spawn(process.execPath, [join(dir, "probe.mjs")], { cwd: dir, env, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (b) => (err += b));
    setTimeout(() => child.kill("SIGTERM"), RUN_MS);
    child.on("exit", (code, sig) => done({ code, sig, err }));
  });
}

for (const { sha, pv } of olds) {
  const old = await serve((f) => (f === "install.sh" || f === "install.ps1" ? show(sha, `server/public/${f}`) : /^probe[a-z0-9-]*\.mjs$/.test(f) ? show(sha, `tools/${f}`) : null));
  for (const c of COMBOS) {
    const tag = `v${pv} (${sha.slice(0, 7)}) ${c.name}`;
    const dir = mkdtempSync(join(tmpdir(), "probe-compat-"));
    try {
      // 按旧版 install.sh 装好旧版 (旧更新器放进安装目录再导入, 用的就是那一版的代码)
      const tmpUpd = join(dir, "probe-update.mjs");
      writeFileSync(tmpUpd, show(sha, "tools/probe-update.mjs"));
      const upd = await import(`${pathToFileURL(tmpUpd).href}?v=${sha}${c.name}`);
      const files = await upd.manifest({ server: old.url, ua: UA, shell: c.shell, agent: c.agent });
      for (const f of files) writeFileSync(join(dir, f), show(sha, `tools/${f}`));
      // 旧版自己的更新逻辑升到当前版本
      let err = null;
      await upd.stageAndSwap({ here: dir, server: fresh.url, ua: UA, shell: c.shell, agent: c.agent, version: pv, report: () => {} }).catch((e) => (err = e));
      ok(!err, `${tag}: 远程更新成功${err ? `: ${err.message}` : ""}`);
      if (err) continue;
      ok(readFileSync(join(dir, "probe.mjs"), "utf8") === current, `${tag}: probe.mjs 已是当前版本`);
      const want = await nowUpd.manifest({ server: fresh.url, ua: UA, shell: c.shell, agent: c.agent });
      await nowUpd.heal({ here: dir, server: fresh.url, ua: UA, shell: c.shell, agent: c.agent });
      const miss = want.filter((f) => !existsSync(join(dir, f)));
      ok(miss.length === 0, `${tag}: 开机补齐后当前清单的文件都在${miss.length ? `, 缺 ${miss.join(" ")}` : ""}`);
      const st = selftest(dir, c);
      ok(st.status === 0, `${tag}: 新版自检通过${st.status ? `: ${st.stderr.trim().split("\n").slice(-2).join(" ")}` : ""}`);
      if (!c.shell && !c.agent) {
        const r = await boot(dir);
        ok(r.code === 0 && !/Error|TypeError|SyntaxError/.test(r.err), `${tag}: 新版真起一次能正常退出${r.code === 0 ? "" : `: 退出码 ${r.code} ${r.err.slice(-200)}`}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  old.server.close();
}
fresh.server.close();
console.log(`\n${pass} 项通过, ${fail} 项失败`);
process.exit(fail ? 1 : 0);
