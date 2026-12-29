// 人员池读副本合成 (#1803): CLI 用与主 DO 同一份协议代码 (protocol/src/v1/agents-mirror.ts) 合成 GET /ctx/agents, 这里打成 CLI 能直接 import 的单文件; --check 只核对是否最新
//   node --import tsx tools/gen-agents-compose.ts [--check]   (pnpm run gen:agents)
import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

export const OUT = "cli/src/agents-compose.gen.mjs";
const HEAD = "// 由 tools/gen-agents-compose.ts 从 protocol/src/v1/agents-mirror.ts 与 agent-swap.ts 打包 (pnpm run gen:agents), 不要手改; 与主 DO 合成人员池与桥接监控, 服务端自动换人是同一份代码 (#1803, #1853, #2014)\n";

export async function render(): Promise<string> {
  const r = await build({ stdin: { contents: 'export { composeAgents } from "./protocol/src/v1/agents-mirror";\nexport { dispatchFailCore, swapCandidates, swapCause, swapReinitFirst } from "./protocol/src/v1/agent-swap";\nexport { pickBlock, pickTier } from "./protocol/src/v1/agent-pick";\nexport { ctxBridgesOf } from "./protocol/src/v1/agents-rows";', resolveDir: ".", loader: "ts" }, bundle: true, format: "esm", platform: "neutral", target: "es2022", write: false, legalComments: "none", charset: "utf8" });
  return HEAD + r.outputFiles[0]!.text;
}

async function main(): Promise<void> {
  const next = await render();
  let cur: string | null = null;
  try {
    cur = readFileSync(OUT, "utf8");
  } catch {
    cur = null;
  }
  if (process.argv.includes("--check")) {
    if (cur !== next) (console.error(`${OUT} 不是最新, 跑 pnpm run gen:agents`), process.exit(1));
  } else if (cur !== next) writeFileSync(OUT, next);
}

if (process.argv[1]?.endsWith("gen-agents-compose.ts")) void main();
