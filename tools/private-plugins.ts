// 私有源服务端插件 (#207): gen 挂载并生成登记表 (postinstall 也跑, 没有私有源时生成空表); test 跑挂上的插件单测
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { discover, mount, sourcesOf, testsOf, viewTestGaps } from "./private-plugins-lib";

const root = dirname(import.meta.dirname);
const cmd = process.argv[2] ?? "gen";

if (cmd === "gen") {
  const { found, errors } = discover(sourcesOf(root));
  for (const e of errors) console.error(`::error::私有插件: ${e}`);
  if (errors.length) process.exit(1);
  mount(root, found);
  console.log(found.length ? `私有服务端插件: ${found.map((f) => f.id).join(", ")}` : "没有私有服务端插件, 生成空登记表");
} else if (cmd === "test") {
  const gaps = viewTestGaps(discover(sourcesOf(root)).found);
  for (const g of gaps) console.error(`::error::私有插件: ${g}`);
  if (gaps.length) process.exit(1);
  const files = testsOf(root);
  if (!files.length) {
    console.log("没有挂载的私有插件单测");
    process.exit(0);
  }
  const r = spawnSync(process.execPath, ["--import", "tsx", "--test", ...files], { cwd: join(root, "server"), stdio: "inherit" });
  process.exit(r.status ?? 1);
} else {
  console.error("用法: node --import tsx tools/private-plugins.ts gen|test");
  process.exit(2);
}
