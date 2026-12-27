// 预设补种自测: node tools/e2e-agent-presets.mjs (老主机补一次 omp, 删了不再加回; 没装 omp 不写)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "./probe-agent-store.mjs";
import { PRESETS } from "./probe-agent-const.mjs";

let pass = 0;
const fails = [];
function check(what, cond) {
  if (cond) pass++;
  else fails.push(what);
  console.log(`${cond ? "通过" : "失败"}: ${what}`);
}
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const ids = (s) => s.instances.map((i) => i.id);
const oldPath = process.env.PATH;

const bin = tmp("agp-bin-");
process.env.PATH = bin;
// 用户级目录也会被找, 换成空的临时 HOME
const oldHome = process.env.HOME;
process.env.HOME = tmp("agp-home-");
const fresh = openStore(tmp("agp-a-"));
check("没装 omp: 新主机不写 omp", !ids(fresh).includes("omp") && ids(fresh).length === 3);

fs.writeFileSync(path.join(bin, "omp"), "#!/bin/sh\n", { mode: 0o755 });
const home = tmp("agp-b-");
fs.writeFileSync(path.join(home, "instances.json"), JSON.stringify([{ id: "claude", name: "Claude Code", kind: "claude", cmd: "npx", args: [] }]));
const s1 = openStore(home);
check("老主机装了 omp: 补一次", ids(s1).join() === "claude,omp" && s1.instances[1].cmd === path.join(bin, "omp") && s1.instances[1].args.join() === "acp" && !("needs" in s1.instances[1]));
check("用户删掉的 codex 不被补回", !ids(s1).includes("codex"));
s1.instances = s1.instances.filter((i) => i.id !== "omp");
s1.save("instances");
check("删了 omp 再开: 不再加回", !ids(openStore(home)).includes("omp"));
process.env.PATH = oldPath;
process.env.HOME = oldHome;

// 探针单独发版不引协议, 预设两份: 与协议 AG_INSTANCE_PRESETS (网页设置页, 上手指引, 未登录卡读它) 逐条同名同命令 (#1144 第 3 轮)
const proto = fs.readFileSync(new URL("../protocol/src/v1/agent-gui.ts", import.meta.url), "utf8");
for (const p of PRESETS) check(`预设 ${p.kind} 同协议 AG_INSTANCE_PRESETS`, proto.includes(`${p.kind}: { name: ${JSON.stringify(p.name)}, cmd: ${JSON.stringify(p.cmd)}, args: [${p.args.map((a) => JSON.stringify(a)).join(", ")}]`));

console.log(`\n${pass} 项通过, ${fails.length} 项失败`);
if (fails.length) process.exit(1);
