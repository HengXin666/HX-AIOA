// 探针远程更新 (#206): 新版自检不过就不动当前文件; 过了才备份并换上; 新版起不来按开机标记换回旧版
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-expect-error 探针脚本是纯 JS
import { heal, stageAndSwap } from "../../tools/probe-update.mjs";

const TOOLS = fileURLToPath(new URL("../../tools/", import.meta.url));
const BASE = ["probe.mjs", "probe-link.mjs", "probe-update.mjs", "probe-state.mjs", "probe-alert.mjs", "probe-term.mjs", "probe-term-ring.mjs", "probe-fs.mjs"];
const UA = "test";
const INSTALL = `FILES="${BASE.join(" ")}"\n[ "$AGENT_ON" = 1 ] && FILES="$FILES probe-agent.mjs"\n[ "$AGENT_ON" != 1 ] && [ "$SHELL_ON" = 1 ] && FILES="$FILES probe-agent-platform.mjs"\n`;

// 一个假的服务端: 按文件名给 files 里的内容
async function serve(files: Record<string, string>): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    const name = (req.url ?? "/").slice(1);
    if (!(name in files)) return void res.writeHead(404).end();
    res.writeHead(200).end(files[name]);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, server };
}

const real = (f: string) => readFileSync(join(TOOLS, f), "utf8");
function installed(): string {
  const dir = mkdtempSync(join(tmpdir(), "probe-up-"));
  for (const f of [...BASE, "probe-agent-platform.mjs"]) cpSync(join(TOOLS, f), join(dir, f));
  writeFileSync(join(dir, "probe.mjs"), `${real("probe.mjs")}\n// 旧版\n`);
  return dir;
}
const newFiles = () => Object.fromEntries([...BASE, "probe-agent-platform.mjs"].map((f) => [f, real(f)]));

test("新版自检失败: 报错, 当前文件一个都不动, 不留 .update", async () => {
  const dir = installed();
  const before = readFileSync(join(dir, "probe.mjs"), "utf8");
  const { url, server } = await serve({ "install.sh": INSTALL, ...newFiles(), "probe-term.mjs": "export const x = ;" });
  const stages: string[] = [];
  await assert.rejects(stageAndSwap({ here: dir, server: url, ua: UA, shell: true, agent: false, version: 3, report: (s: string) => stages.push(s) }), /自检失败/);
  assert.equal(readFileSync(join(dir, "probe.mjs"), "utf8"), before);
  assert.equal(existsSync(join(dir, ".update")), false);
  assert.equal(existsSync(join(dir, ".update-boot.json")), false);
  assert.ok(stages.includes("download"));
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test("新版自检通过: 旧文件进 .prev, 新文件换上, 写开机标记; 清单里新增的文件也装上", async () => {
  const dir = installed();
  rmSync(join(dir, "probe-fs.mjs"));
  const { url, server } = await serve({ "install.sh": INSTALL, ...newFiles() });
  const n = await stageAndSwap({ here: dir, server: url, ua: UA, shell: true, agent: false, version: 3, report: () => {} });
  assert.ok(n >= BASE.length);
  assert.equal(readFileSync(join(dir, "probe.mjs"), "utf8"), real("probe.mjs"));
  assert.match(readFileSync(join(dir, ".prev", "probe.mjs"), "utf8"), /旧版/);
  assert.ok(existsSync(join(dir, "probe-fs.mjs")));
  assert.equal(JSON.parse(readFileSync(join(dir, ".update-boot.json"), "utf8")).tries, 0);
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test("开机补齐: 旧版远程更新漏掉的模块按 install.sh 补上", async (t) => {
  const dir = installed();
  rmSync(join(dir, "probe-term-ring.mjs"));
  const { url, server } = await serve({ "install.sh": INSTALL, ...newFiles() });
  // heal 的中文日志不能落到 stdout: Node 22 的测试运行器把紧跟在报告帧后的非 ASCII 字节当帧长读, 报 Unable to deserialize cloned data (nodejs/node#65934)
  const log = t.mock.method(console, "log", () => {});
  await heal({ here: dir, server: url, ua: UA, shell: true, agent: false });
  log.mock.restore();
  assert.ok(existsSync(join(dir, "probe-term-ring.mjs")));
  assert.deepEqual(log.mock.calls.map((c) => c.arguments[0]), ["已补齐探针文件 probe-term-ring.mjs"]);
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test("开机保护: 新版连续起不来超过次数, 换回 .prev 里的旧版并退出", () => {
  const dir = installed();
  mkdirSync(join(dir, ".prev"));
  writeFileSync(join(dir, ".prev", "probe.mjs"), "// 旧版本体\n");
  writeFileSync(join(dir, ".update-boot.json"), JSON.stringify({ tries: 3 }));
  const r = spawnSync(process.execPath, [join(dir, "probe.mjs")], { env: { ...process.env, AIOA_SERVER: "http://127.0.0.1:9", AIOA_TOKEN: "x", AIOA_SHELL: "0", AIOA_AGENT: "0" }, timeout: 15_000 });
  assert.equal(r.status, 1);
  assert.equal(readFileSync(join(dir, "probe.mjs"), "utf8"), "// 旧版本体\n");
  assert.equal(existsSync(join(dir, ".update-boot.json")), false);
  rmSync(dir, { recursive: true, force: true });
});
