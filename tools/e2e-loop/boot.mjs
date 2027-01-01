// 端到端实测的本地环境 (#2544): 临时目录里起静态市场 (只放随部署的云 Agent 网关清单) 与 wrangler dev --local, 用完收掉
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const V1 = "/api/v1";
const BOOT_MS = 180_000;
const MANIFEST = new URL("../../server/src/cloud-agent/manifest.json", import.meta.url).pathname;
const SERVER_DIR = new URL("../../server/", import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function freePort() {
  const s = netServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

/** 市场只列云 Agent 网关一项: 清单照随部署副本, 提示词与介绍放占位 (放行按清单 + 提示词算摘要)。 */
function marketDir(root) {
  const m = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const dir = join(root, "market", m.id);
  mkdirSync(dir, { recursive: true });
  const pick = (keys) => Object.fromEntries(keys.filter((k) => m[k] !== undefined).map((k) => [k, m[k]]));
  writeFileSync(join(root, "market", "index.json"), JSON.stringify({ plugins: [{ ...pick(["id", "name", "summary", "version", "icon", "tags", "author", "clients", "engines", "tenancy", "category"]), manifest: m }] }));
  copyFileSync(MANIFEST, join(dir, "plugin.json"));
  writeFileSync(join(dir, m.prompt ?? "prompt.md"), "端到端实测用的占位提示词\n");
  writeFileSync(join(dir, m.readme ?? "README.md"), `# ${m.name}\n`);
  return { dir: join(root, "market"), id: m.id };
}

function serveDir(dir) {
  const srv = createServer((req, res) => {
    try {
      res.end(readFileSync(join(dir, decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).replace(/\.\.+/g, ""))));
    } catch {
      res.statusCode = 404;
      res.end("not found");
    }
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() })));
}

/** 起服务端: 返回地址, 一次性初始化码, 市场里的插件 id, 日志与收尾; --local-upstream 让 Worker 看到的是本机地址 (回调与网页指引不指向线上域名)。 */
export async function bootServer(run) {
  const root = mkdtempSync(join(tmpdir(), "aioa-loop-e2e-"));
  const market = marketDir(root);
  const mk = await serveDir(market.dir);
  const port = await freePort();
  const code = `setup-${run}`;
  const args = ["exec", "wrangler", "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--local-upstream", `127.0.0.1:${port}`, "--persist-to", join(root, "state")];
  for (const [k, v] of [["AUTH_TOKEN", `auth-${run}`], ["TOKEN_SECRET", `secret-${run}`], ["SETUP_CODE", code], ["PLUGIN_MARKET", mk.url]]) args.push("--var", `${k}:${v}`);
  const child = spawn("pnpm", args, { cwd: SERVER_DIR, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const server = `http://127.0.0.1:${port}`;
  const up = () => fetch(`${server}${V1}/setup`).then((r) => r.ok, () => false);
  const end = Date.now() + BOOT_MS;
  while (Date.now() < end && child.exitCode === null && !(await up())) await sleep(500);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // 已退出
    }
    mk.close();
    rmSync(root, { recursive: true, force: true });
  };
  process.on("exit", stop);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));
  if (!(await up())) {
    stop();
    throw new Error(`本地服务端没起来:\n${log.slice(-4000)}`);
  }
  return { server, code, plugin: market.id, log: () => log, stop };
}
