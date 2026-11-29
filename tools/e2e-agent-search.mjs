// 探针 fs/files 与 fs/search 自测: node tools/e2e-agent-search.mjs (在临时目录里建仓库, 不碰真实工作区)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fsFiles, fsSearch, SEARCH_MAX } from "./probe-agent-search.mjs";

const failures = [];
let passed = 0;
function check(name, ok, detail = "") {
  if (ok) passed++;
  else failures.push(name);
  console.log(`${ok ? "通过" : "失败"}: ${name}${ok || !detail ? "" : ` (${detail})`}`);
}
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const MANY = 300;

function repo() {
  const dir = tmp("agsearch-");
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  put(dir, ".gitignore", "dist/\n*.log\n");
  put(dir, "src/app.ts", "const Hello = 1;\nexport const helloWorld = Hello;\n// 你好 世界\n");
  put(dir, "src/中文.md", "上传头像\n");
  g("add", ".");
  g("-c", "user.email=e2e@x", "-c", "user.name=e2e", "commit", "-q", "-m", "init");
  put(dir, "new.txt", "untracked hello\n");
  put(dir, "dist/out.js", "hello from dist\n");
  put(dir, "debug.log", "hello log\n");
  put(dir, "many.txt", Array.from({ length: MANY }, () => "needle").join("\n"));
  return dir;
}

async function run(engine) {
  if (engine) process.env.AIOA_SEARCH_ENGINE = engine;
  else delete process.env.AIOA_SEARCH_ENGINE;
  const tag = engine ?? "rg";
  const dir = repo();
  const ff = await fsFiles(dir);
  check(`[${tag}] fs/files 含已跟踪与未跟踪`, ff.source === "git" && ff.files.includes("src/app.ts") && ff.files.includes("new.txt") && ff.files.includes("src/中文.md"), JSON.stringify(ff));
  check(`[${tag}] fs/files 跳过 .gitignore`, !ff.files.includes("dist/out.js") && !ff.files.includes("debug.log"));

  const ci = await fsSearch(dir, { q: "hello" });
  const paths = new Set(ci.matches.map((m) => m.path));
  check(`[${tag}] 默认不区分大小写`, ci.matches.filter((m) => m.path === "src/app.ts").length === 2 && paths.has("new.txt"), JSON.stringify(ci));
  check(`[${tag}] 搜索跳过 .gitignore`, !paths.has("dist/out.js") && !paths.has("debug.log"));
  const cs = await fsSearch(dir, { q: "Hello", case: true });
  const m = cs.matches.find((x) => x.path === "src/app.ts" && x.line === 2);
  check(`[${tag}] 区分大小写 + 行列`, cs.matches.every((x) => x.text.includes("Hello")) && m?.col === 27, JSON.stringify(cs.matches));
  const wd = await fsSearch(dir, { q: "hello", word: true, case: true });
  check(`[${tag}] 全词`, wd.matches.length === 1 && wd.matches[0].path === "new.txt", JSON.stringify(wd.matches));
  const rx = await fsSearch(dir, { q: "hello[A-Z]\\w+", regex: true });
  check(`[${tag}] 正则`, rx.matches.length === 1 && rx.matches[0].line === 2);
  const zh = await fsSearch(dir, { q: "世界" });
  check(`[${tag}] 中文与列号按字符`, zh.matches[0]?.path === "src/app.ts" && zh.matches[0].line === 3 && zh.matches[0].col === 7, JSON.stringify(zh));
  const cap = await fsSearch(dir, { q: "needle" });
  check(`[${tag}] 结果封顶 ${SEARCH_MAX}`, cap.matches.length <= SEARCH_MAX && cap.truncated === true, `${cap.matches.length} ${cap.truncated}`);
  const bad = await fsSearch(dir, { q: "(", regex: true }).then(() => "", (e) => e.message);
  check(`[${tag}] 正则写错报错`, bad.length > 0);
  const empty = await fsSearch(dir, { q: "  " }).then(() => "", (e) => e.message);
  check(`[${tag}] 空查询报错`, empty === "搜索内容不能为空");
  check(`[${tag}] 引擎`, ci.engine === (engine ?? "rg") || (!engine && ci.engine === "git"), ci.engine);
  fs.rmSync(dir, { recursive: true, force: true });
}

async function noGit() {
  const dir = tmp("agsearch-plain-");
  put(dir, "a/b.txt", "plain hello\n");
  put(dir, "node_modules/x/y.js", "hello\n");
  const ff = await fsFiles(dir);
  check("非仓库: 逐层遍历并跳过 node_modules", ff.source === "walk" && ff.files.includes("a/b.txt") && !ff.files.some((f) => f.startsWith("node_modules")), JSON.stringify(ff));
  process.env.AIOA_SEARCH_ENGINE = "git";
  const r = await fsSearch(dir, { q: "plain" });
  check("非仓库: git grep --no-index 兜底", r.matches.length === 1 && r.matches[0].path === "a/b.txt", JSON.stringify(r));
  fs.rmSync(dir, { recursive: true, force: true });
}

await run();
await run("git");
await noGit();
console.log(`\n${passed} 项通过, ${failures.length} 项失败`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(failures.length ? 1 : 0);
