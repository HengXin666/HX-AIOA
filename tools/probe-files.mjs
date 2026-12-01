#!/usr/bin/env node
// 探针文件清单的唯一来源是 server/public/install.sh 的 FILES 行 (探针远程更新, install.ps1 都从它解析)。
// 这里按它算出服务端要发的全部探针文件, 部署时照单复制, 不再在 deploy.yml 里另抄一份 (另抄会漏, 漏了远程更新就拿到 401)。
// 用法: node tools/probe-files.mjs check            核对清单: 文件都在 tools/, 清单里的文件相对导入的模块也都在清单里
//       node tools/probe-files.mjs copy <目录>      核对后把清单里的文件复制到目录 (部署用 server/public)
import { cpSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOOLS = join(ROOT, "tools");
const INSTALL_SH = join(ROOT, "server/public/install.sh");
const INSTALL_PS1 = join(ROOT, "server/public/install.ps1");
const FILE_RE = /^probe(-[a-z0-9-]+)?\.mjs$/;
const IMPORT_RE = /(?:from\s+|import\s*\(\s*)["'`]\.\/(probe[a-z0-9-]*\.mjs)["'`]/g;

/** install.sh 每条 FILES= 行里的文件, 加上 install.ps1 固定列的; 去重 */
export function probeFiles(sh = readFileSync(INSTALL_SH, "utf8"), ps1 = existsSync(INSTALL_PS1) ? readFileSync(INSTALL_PS1, "utf8") : "") {
  const out = new Set();
  for (const m of sh.matchAll(/FILES="(?:\$FILES )?([^"]+)"/g)) for (const f of m[1].split(/\s+/)) if (FILE_RE.test(f)) out.add(f);
  const list = /\$files = @\(([^)]*)\)/.exec(ps1)?.[1] ?? "";
  for (const m of list.matchAll(/"([^"]+)"/g)) if (FILE_RE.test(m[1])) out.add(m[1]);
  return [...out];
}

/** 清单的问题列表, 空数组是没问题 */
export function problems(files = probeFiles(), dir = TOOLS) {
  const out = [];
  const set = new Set(files);
  if (!set.has("probe.mjs")) out.push("清单里没有 probe.mjs");
  for (const f of files) {
    if (!existsSync(join(dir, f))) {
      out.push(`清单里的 ${f} 不在 tools/`);
      continue;
    }
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(IMPORT_RE)) if (!set.has(m[1])) out.push(`${f} 导入了 ${m[1]}, 但它不在 install.sh 清单里`);
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, dest] = process.argv.slice(2);
  const files = probeFiles();
  const bad = problems(files);
  if (bad.length) {
    for (const b of bad) console.error(`探针清单: ${b}`);
    process.exit(1);
  }
  if (cmd === "copy") {
    if (!dest) throw new Error("copy 需要目标目录");
    for (const f of files) cpSync(join(TOOLS, f), join(dest, f));
    console.log(`已复制 ${files.length} 个探针文件到 ${dest}`);
  } else console.log(`探针清单 ${files.length} 个文件, 没问题`);
}
