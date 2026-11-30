import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// install.sh 按文件清单下载探针; 新增的 probe-agent-*.mjs 没进清单, 重装后探针起不来 (R9 踩过)
const ROOT = join(import.meta.dirname, "..", "..");
const TOOLS = join(ROOT, "tools");
const IMPORT_RE = /from\s+"\.\/(probe-agent[\w-]*\.mjs)"/g;

test("探针安装清单: probe-agent.mjs 递归引用到的文件都在 install.sh 的 FILES 里", () => {
  const sh = readFileSync(join(ROOT, "server", "public", "install.sh"), "utf8");
  const line = sh.split("\n").find((l) => l.includes("AGENT_ON") && l.includes("FILES=")) ?? "";
  const listed = new Set(line.match(/probe-agent[\w-]*\.mjs/g) ?? []);
  const need = new Set<string>(["probe-agent.mjs"]);
  const todo = ["probe-agent.mjs"];
  const exists = new Set(readdirSync(TOOLS));
  while (todo.length) {
    const f = todo.pop() as string;
    for (const m of readFileSync(join(TOOLS, f), "utf8").matchAll(IMPORT_RE)) {
      const dep = m[1] as string;
      if (need.has(dep) || !exists.has(dep)) continue;
      need.add(dep);
      todo.push(dep);
    }
  }
  const missing = [...need].filter((f) => !listed.has(f));
  assert.deepEqual(missing, [], `install.sh 缺: ${missing.join(" ")}`);
});
