// 路径常量单一来源 (#1194 H7 第 4 块): 协议里值以 /api 开头的字符串常量, 生成 CLI 与安卓的同名常量; --check 只核对是否最新
// 安卓宿主要用的插件 id 与界面 id (#1311) 同样从协议生成 (ProtoIds.kt), 客户端源码不手写插件 id
//   node --import tsx tools/gen-paths.ts [--check]   (pnpm run gen:paths)
import { readFileSync, writeFileSync } from "node:fs";
import * as protocol from "@hx-aioa/protocol";

export const CLI_OUT = "cli/src/paths.gen.mjs";
export const KT_OUT = "client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/ApiPaths.kt";
export const KT_IDS_OUT = "client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/ProtoIds.kt";
export const GEN_MARK = "由 tools/gen-paths.ts 从协议生成";
// 安卓宿主还在用的协议 id: 待办的本机缓存, 闹钟, 看板与详情宿主 (待办插件的 pdata 与 app.page 挂载)
export const KT_IDS = ["TODO_PLUGIN", "TODO_LEGACY_ID", "TODO_BOARD_VIEW", "TODO_BOARD_PAGE"] as const;

/** 协议导出的路径常量, 按名字排序: [名字, 值]。 */
export function protocolPaths(mod: Record<string, unknown> = protocol): [string, string][] {
  return Object.entries(mod)
    .filter((e): e is [string, string] => typeof e[1] === "string" && e[1].startsWith("/api/") && /^[A-Z][A-Z0-9_]*$/.test(e[0]))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export function renderCli(paths: [string, string][]): string {
  const head = [`// ${GEN_MARK} (pnpm run gen:paths), 不要手改; 值与协议 protocol/src 里的同名常量一致`, ""];
  return [...head, ...paths.map(([k, v]) => `export const ${k} = ${JSON.stringify(v)};`), ""].join("\n");
}

// 安卓的路径相对服务端根 (不带前导 /), 与 Constants.kt 的惯例一致
export function renderKt(paths: [string, string][]): string {
  const rows = paths.map(([k, v]) => `    const val ${k} = ${JSON.stringify(v.slice(1)).replace(/\$/g, "\\$")}`);
  return ["package com.hengxin.aioa.proto", "", `// ${GEN_MARK} (pnpm run gen:paths), 不要手改; 值相对服务端根, 与协议同名常量去掉前导 /`, "object ApiPaths {", ...rows, "}", ""].join("\n");
}

/** 协议里这些字符串常量的值; 缺一个就是协议改了名, 直接报错。 */
export function protocolIds(names: readonly string[] = KT_IDS, mod: Record<string, unknown> = protocol): [string, string][] {
  return names.map((k) => {
    const v = mod[k];
    if (typeof v !== "string") throw new Error(`协议没有字符串常量 ${k}`);
    return [k, v];
  });
}

export function renderKtIds(ids: [string, string][]): string {
  const rows = ids.map(([k, v]) => `    const val ${k} = ${JSON.stringify(v).replace(/\$/g, "\\$")}`);
  return ["package com.hengxin.aioa.proto", "", `// ${GEN_MARK} (pnpm run gen:paths), 不要手改; 值与协议同名常量一致`, "object ProtoIds {", ...rows, "}", ""].join("\n");
}

const read = (f: string) => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return null;
  }
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const paths = protocolPaths();
  const outs: [string, string][] = [
    [CLI_OUT, renderCli(paths)],
    [KT_OUT, renderKt(paths)],
    [KT_IDS_OUT, renderKtIds(protocolIds())],
  ];
  if (process.argv.includes("--check")) {
    const stale = outs.filter(([f, text]) => read(f) !== text).map(([f]) => f);
    if (stale.length) {
      console.error(`路径常量生成文件不是最新: ${stale.join(", ")}; 跑 pnpm run gen:paths 后提交`);
      process.exit(1);
    }
    console.log(`gen:paths 最新 (${paths.length} 条)`);
  } else {
    for (const [f, text] of outs) writeFileSync(f, text);
    console.log(`gen:paths 写了 ${outs.map(([f]) => f).join(", ")} (${paths.length} 条)`);
  }
}
