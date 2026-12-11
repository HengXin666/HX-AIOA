// 提示词默认正文 (server/src/prompts/<id>.md) 生成 defaults.ts 与探针自带的默认 (tools/probe-agent-prompts-default.mjs); --check 只核对是否最新
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { probePrompts, PROMPT_DEFS } from "@hx-aioa/protocol";

const DIR = join("server", "src", "prompts");
const OUT = join(DIR, "defaults.ts");
const PROBE_OUT = join("tools", "probe-agent-prompts-default.mjs");
const EXT = ".md";
const readMd = (dir: string, id: string) => readFileSync(join(dir, id + EXT), "utf8").replace(/\n$/, "");

/** 按注册表顺序读出每个 .md (去掉文件末尾的一个换行), 拼成 defaults.ts 的全文。 */
export function renderDefaults(dir = DIR): string {
  const files = new Set(readdirSync(dir).filter((f) => f.endsWith(EXT)));
  const ids: string[] = PROMPT_DEFS.map((d) => d.id);
  const extra = [...files].filter((f) => !ids.includes(f.slice(0, -EXT.length)));
  const missing = ids.filter((id) => !files.has(id + EXT));
  if (extra.length || missing.length) throw new Error(`提示词文件与注册表对不上: 多了 ${extra.join(", ") || "无"}, 缺了 ${missing.join(", ") || "无"}`);
  const rows = ids.map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(readMd(dir, id))},`);
  return ["// 由 tools/gen-prompts.ts 从同目录的 .md 生成 (npm run gen:prompts), 不要手改", 'import type { PromptId } from "@hx-aioa/protocol";', "", "export const PROMPT_DEFAULTS: Record<PromptId, string> = {", ...rows, "};", ""].join("\n");
}

/** 探针组的默认正文按节拆开, 探针连不上 Hub 时用。 */
export function renderProbeDefaults(dir = DIR): string {
  const data = JSON.stringify(probePrompts((id) => readMd(dir, id)), null, 2);
  return ["// 由 tools/gen-prompts.ts 从 server/src/prompts 的 .md 生成 (npm run gen:prompts), 不要手改", `export const PROBE_PROMPT_DEFAULTS = ${data};`, ""].join("\n");
}

if (process.argv[1]?.endsWith("gen-prompts.ts")) {
  for (const [out, text] of [
    [OUT, renderDefaults()],
    [PROBE_OUT, renderProbeDefaults()],
  ]) {
    if (!process.argv.includes("--check")) writeFileSync(out, text);
    else if (readFileSync(out, "utf8") !== text) {
      console.error(`${out} 不是最新, 运行 pnpm run gen:prompts`);
      process.exitCode = 1;
    }
  }
}
