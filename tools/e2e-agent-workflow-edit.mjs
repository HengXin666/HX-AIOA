// 网页编辑工作流定义 (#221): workflow/source, check (问题带行号, 不落盘), save (新建, 改, 别处改过就拒, 同名就拒), delete
// 用法: node tools/e2e-agent-workflow-edit.mjs   (不需要服务端; 临时目录)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startWorkflowEngine, workflowHx } from "./probe-agent-workflow.mjs";

const DIR = [".hxoa", "workflows"];

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const fails = (p) => Promise.resolve().then(p).then(() => "", (e) => e.message);
const json = (v) => JSON.stringify(v, null, 2);

const def = (name, extra = {}) => ({ name, title: `标题 ${name}`, triggers: [{ kind: "manual" }, { kind: "schedule", at: "09:00" }], steps: [{ name: "a", kind: "command", run: "true" }, { name: "b", kind: "agent", prompt: "看 {{steps.a.result}}" }], ...extra });

async function main() {
  const cwd = tmp("wf-edit-repo-");
  const deps = { home: tmp("wf-edit-home-"), createSession: async () => ({ sid: "s" }), prompt: async () => "" };
  const engine = startWorkflowEngine(deps);
  const hx = (m, p = {}) => workflowHx(deps, m, { cwd, ...p });

  const ok = await hx("workflow/check", { text: json(def("nightly")) });
  check("check: 写对的给预览", ok.problems.length === 0 && ok.def?.name === "nightly" && ok.def.steps === 2, JSON.stringify(ok));
  check("check: 预览带每一步与触发说明", JSON.stringify(ok.def?.plan) === JSON.stringify([{ name: "a", kind: "command" }, { name: "b", kind: "agent" }]) && ok.def.triggers.join("|") === "手动|每天 09:00", JSON.stringify(ok.def));
  check("check: 不落盘", !fs.existsSync(path.join(cwd, ...DIR)));

  const badText = json(def("x", { steps: [{ name: "a", kind: "command", run: "true" }, { name: "b", kind: "fly" }] }));
  const bad = await hx("workflow/check", { text: badText });
  const kindLine = badText.split("\n").findIndex((l) => l.includes('"fly"')) + 1;
  check("check: 写错的指出行号", !bad.def && bad.problems.some((p) => p.line === kindLine && /kind/.test(p.message)), JSON.stringify(bad));
  const syn = await hx("workflow/check", { text: '{\n  "name": "x"\n  "steps": []\n}' });
  check("check: JSON 语法错带行号", syn.problems.length === 1 && typeof syn.problems[0].line === "number" && /JSON/.test(syn.problems[0].message), JSON.stringify(syn));
  check("check: 空的报错", /空/.test(await fails(() => hx("workflow/check", { text: "  " }))));

  const notSaved = await hx("workflow/save", { text: badText });
  check("save: 写错的不保存, 原样给问题", notSaved.saved === false && notSaved.problems.length > 0 && !fs.existsSync(path.join(cwd, ...DIR, "x.json")));

  const text1 = json(def("nightly"));
  const s1 = await hx("workflow/save", { text: text1 });
  check("save: 新建按工作流名起文件", s1.saved && s1.file === ".hxoa/workflows/nightly.json" && fs.readFileSync(path.join(cwd, ...DIR, "nightly.json"), "utf8") === text1, JSON.stringify(s1));
  const defs = await hx("workflow/defs");
  check("save: 存好的出现在定义列表", defs.defs.some((d) => d.name === "nightly" && d.file === s1.file));
  const again = await hx("workflow/save", { text: text1 });
  check("save: 新建时名字已被占用就不存", again.saved === false && /重复/.test(again.problems[0]?.message ?? ""), JSON.stringify(again));
  fs.writeFileSync(path.join(cwd, ...DIR, "taken.json"), "{");
  check("save: 新建时同名文件已在 (哪怕写坏了) 就拒", /已有/.test(await fails(() => hx("workflow/save", { text: json(def("taken")) }))));
  fs.rmSync(path.join(cwd, ...DIR, "taken.json"));

  const src = await hx("workflow/source", { file: s1.file });
  check("source: 给原文", src.text === text1 && src.file === s1.file);
  const text2 = json(def("nightly", { title: "改过" }));
  const s2 = await hx("workflow/save", { file: s1.file, base: src.text, text: text2 });
  check("save: 带 base 改已有文件", s2.saved && fs.readFileSync(path.join(cwd, ...DIR, "nightly.json"), "utf8") === text2);
  const stale = await fails(() => hx("workflow/save", { file: s1.file, base: text1, text: text1 }));
  check("save: 别处改过 (base 不对) 就拒", /别处被改过/.test(stale), stale);

  await hx("workflow/save", { text: json(def("other")) });
  const dup = await hx("workflow/save", { file: "other.json", base: (await hx("workflow/source", { file: "other.json" })).text, text: json(def("nightly")) });
  check("save: 改成别的文件已用的名字就拒", dup.saved === false && /重复/.test(dup.problems[0]?.message ?? ""), JSON.stringify(dup));

  for (const f of ["../x.json", "a/../../x.json", ".x.json", "x.txt", "/etc/passwd"]) {
    const e = await fails(() => hx("workflow/source", { file: f }));
    check(`文件名只认 .hxoa/workflows 下的 json: ${f}`, /文件名不对|没有这个文件/.test(e) && !e.includes("passwd:"), e);
  }
  check("source: 不存在的报错", /没有这个文件/.test(await fails(() => hx("workflow/source", { file: "nope.json" }))));

  const del0 = await fails(() => hx("workflow/delete", { file: "other.json", base: "旧的" }));
  check("delete: 别处改过就拒", /别处被改过/.test(del0));
  const del = await hx("workflow/delete", { file: "other.json", base: (await hx("workflow/source", { file: "other.json" })).text });
  check("delete: 删掉文件", del.deleted && !fs.existsSync(path.join(cwd, ...DIR, "other.json")));
  check("未知方法照样报错", /未知方法/.test(await fails(() => hx("workflow/nope"))));

  engine.stop();
  console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
