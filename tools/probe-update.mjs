// 探针远程更新 (#206): 更新不能影响正在跑的探针。
// 1. 新版全部下载到 .update/ (旧文件不动, 探针照常在线); 2. 用同一个 node 在 .update/ 里自检 (AIOA_SELFTEST=1 只加载全部模块就退出);
// 3. 自检过了才把当前文件备份到 .prev/ 再换上新版, 写开机标记后退出, 由守护进程拉起; 任一步失败删掉 .update/ 继续用旧版。
// 新版起不来 (连续几次没连上服务端就退出) 时, probe.mjs 开头的开机保护按标记把 .prev/ 换回去。
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const PROBE_FILE = /^probe(-[a-z0-9-]+)?\.mjs$/;
export const STAGE_DIR = ".update";
export const PREV_DIR = ".prev";
export const BOOT_MARK = ".update-boot.json";
const SELFTEST_MS = 30_000;

async function fetchFile(server, ua, f) {
  const res = await fetch(new URL(`/${f}`, server), { headers: { "User-Agent": ua } });
  if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// 按 install.sh 的清单算出这台机器该有的文件 (与 install.ps1 同样从 install.sh 解析, 不另抄)
export async function manifest({ server, ua, shell, agent }) {
  const lines = (await fetchFile(server, ua, "install.sh")).toString("utf8").split("\n");
  const pick = (re) => (lines.find((l) => re.test(l))?.match(/FILES="(?:\$FILES )?([^"]+)"/)?.[1] ?? "").split(/\s+/);
  const want = [...pick(/^FILES="probe\.mjs /), ...(agent ? pick(/AGENT_ON" = 1 \] && FILES=/) : []), ...(shell && !agent ? pick(/AGENT_ON" != 1 \].*FILES=/) : [])];
  const files = want.filter((f) => PROBE_FILE.test(f));
  if (!files.includes("probe.mjs")) throw new Error("install.sh 里找不到探针文件清单");
  return files;
}

// 开机时补齐缺的文件 (旧版远程更新只下载已有的文件名, 新版新增的模块会缺)
export async function heal({ here, server, ua, shell, agent }) {
  const files = await manifest({ server, ua, shell, agent });
  for (const f of files) {
    if (existsSync(join(here, f))) continue;
    writeFileSync(join(here, `${f}.tmp`), await fetchFile(server, ua, f));
    renameSync(join(here, `${f}.tmp`), join(here, f));
    console.log(`已补齐探针文件 ${f}`);
  }
}

// 在 .update/ 里用同样的环境起一次自检: 只加载模块, 不连服务端
function selftest(dir, shell, agent) {
  return new Promise((ok, no) => {
    const env = { ...process.env, AIOA_SELFTEST: "1", AIOA_SHELL: shell ? "1" : "0", AIOA_AGENT: agent ? "1" : "0" };
    const child = spawn(process.execPath, [join(dir, "probe.mjs")], { cwd: dir, env, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (b) => (err = (err + b.toString()).slice(-400)));
    const timer = setTimeout(() => (child.kill("SIGKILL"), no(new Error("新版自检超时"))), SELFTEST_MS);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) ok();
      else no(new Error(`新版自检失败: ${err.trim().split("\n").filter(Boolean).slice(-2).join(" ") || `退出码 ${code}`}`));
    });
  });
}

// 下载 → 自检 → 备份 → 换上; 失败抛错, 当前版本和文件都不受影响
export async function stageAndSwap({ here, server, ua, shell, agent, version, report }) {
  const stage = join(here, STAGE_DIR);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage);
  try {
    const have = readdirSync(here).filter((f) => PROBE_FILE.test(f));
    const files = [...new Set([...(await manifest({ server, ua, shell, agent })), ...have])];
    report("download", { done: 0, total: files.length });
    for (const [i, f] of files.entries()) {
      writeFileSync(join(stage, f), await fetchFile(server, ua, f));
      report("download", { done: i + 1, total: files.length });
    }
    await selftest(stage, shell, agent);
    const prev = join(here, PREV_DIR);
    rmSync(prev, { recursive: true, force: true });
    mkdirSync(prev);
    for (const f of have) cpSync(join(here, f), join(prev, f));
    for (const f of files) renameSync(join(stage, f), join(here, f));
    writeFileSync(join(here, BOOT_MARK), JSON.stringify({ from: version, at: Date.now(), tries: 0 }));
    return files.length;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
