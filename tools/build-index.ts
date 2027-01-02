// 生成聚合索引: 把每个插件的 plugin.json 内嵌进 index.json, 服务端看列表和详情只拉一次索引
// 用法: node --import tsx tools/build-index.ts [市场目录]; 改了清单后跑一次再提交, CI 检查是否同步
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_INDEX_FILE, PLUGIN_MANIFEST_FILE } from "@hx-aioa/protocol";
import { assetHashes, themeFiles } from "./plugin-index";

const root = process.argv[2] ?? "plugins";
const file = join(root, PLUGIN_INDEX_FILE);
const index = JSON.parse(readFileSync(file, "utf8")) as { plugins: Record<string, unknown>[] };
for (const e of index.plugins) {
  const m = JSON.parse(readFileSync(join(root, String(e.id), PLUGIN_MANIFEST_FILE), "utf8")) as Record<string, unknown>;
  e.version = m.version;
  // 按端兼容 (#156), 谁能用 (#198), 展示 (#203): 列表不拉清单就能判断与显示; 没写的不加, 读的一方 clients 按 ["android"] 处理
  for (const k of ["icon", "tags", "category", "clients", "engines", "tenancy"] as const) if (m[k] !== undefined) e[k] = m[k];
  // 图标与截图的 sha256 (#203): 服务端代理时核对, 不对就不给图
  const assets = assetHashes(join(root, String(e.id)), m);
  if (Object.keys(assets).length) e.assets = assets;
  else delete e.assets;
  // 主题文件 (S1): 原样内嵌, 服务端列表算预览, 放行时存快照, 不再单独拉
  const themes = themeFiles(join(root, String(e.id)), m);
  if (Object.keys(themes).length) e.themeFiles = themes;
  else delete e.themeFiles;
  e.manifest = m;
}
writeFileSync(file, `${JSON.stringify(index, null, 2)}\n`);
console.log(`已内嵌 ${index.plugins.length} 个清单到 ${file}`);
