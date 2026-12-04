// 提示词默认正文 (server/src/prompts/<id>.md) 生成 defaults.ts; --check 只核对是否最新
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROMPT_DEFS } from "@hx-aioa/protocol";

const DIR = join("server", "src", "prompts");
const OUT = join(DIR, "defaults.ts");
const EXT = ".md";

/** 按注册表顺序读出每个 .md (去掉文件末尾的一个换行), 拼成 defaults.ts 的全文。 */
export function renderDefaults(dir = DIR): string {
  const files = new Set(readdirSync(dir).filter((f) => f.endsWith(EXT)));
  const ids: string[] = PROMPT_DEFS.map((d) => d.id);
  const extra = [...files].filter((f) => !ids.includes(f.slice(0, -EXT.length)));
  const missing = ids.filter((id) => !files.has(id + EXT));
  if (extra.length || missing.length) throw new Error(`提示词文件与注册表对不上: 多了 ${extra.join(", ") || "无"}, 缺了 ${missing.join(", ") || "无"}`);
  const rows = ids.map((id) => `  ${JSON.stringify(id)}: ${JSON.stringify(readFileSync(join(dir, id + EXT), "utf8").replace(/\n$/, ""))},`);
  return ["// 由 tools/gen-prompts.ts 从同目录的 .md 生成 (npm run gen:prompts), 不要手改", 'import type { PromptId } from "@hx-aioa/protocol";', "", "export const PROMPT_DEFAULTS: Record<PromptId, string> = {", ...rows, "};", ""].join("\n");
}

if (process.argv[1]?.endsWith("gen-prompts.ts")) {
  const text = renderDefaults();
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== text) {
      console.error(`${OUT} 不是最新, 运行 npm run gen:prompts`);
      process.exit(1);
    }
  } else writeFileSync(OUT, text);
}
