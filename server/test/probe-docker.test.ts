// Docker 页 (#206) 的探针侧: compose 标签认项目与配置文件, 只读标签里写着的文件 (读不到给原因), 详情整理; kind = "dk" 的会话不开 pty
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDocker } from "../../tools/probe-docker.mjs";
import { composeOf, toInspect, COMPOSE_MAX_BYTES } from "../../tools/probe-docker-compose.mjs";
import { createTerminals } from "../../tools/probe-term.mjs";

type F = Record<string, any>;
const P = "com.docker.compose.project";
const labels = (project: string, dir: string, files: string, service: string) => ({
  [P]: project,
  [`${P}.working_dir`]: dir,
  [`${P}.config_files`]: files,
  "com.docker.compose.service": service,
});

// 假的 Docker Engine API: 只认列表与单个容器详情, 监听在临时目录的 unix socket 上
async function fakeEngine(list: F[], inspect: F): Promise<{ sock: string; server: Server; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "dk-"));
  const sock = join(dir, "docker.sock");
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/v1.41/containers/json")) return void res.end(JSON.stringify(list));
    if (/^\/v1\.41\/containers\/[^/]+\/json$/.test(url)) return void res.end(JSON.stringify(inspect));
    res.writeHead(404).end(JSON.stringify({ message: "no such container" }));
  });
  await new Promise<void>((r) => server.listen(sock, r));
  return { sock, server, dir };
}

function ask(dk: ReturnType<typeof createDocker>, sent: F[], f: F): Promise<F> {
  const id = f.id ?? f.t;
  dk.handle({ sid: "s", ...f, id });
  return new Promise((ok) => {
    const t = setInterval(() => {
      const hit = sent.find((x) => x.id === id);
      if (hit) (clearInterval(t), ok(hit));
    }, 5);
  });
}

test("compose 标签: 项目, 服务, 工作目录, 配置文件 (逗号分隔, 相对路径按工作目录补全); 没有项目标签就不算", () => {
  assert.deepEqual(composeOf(labels("site", "/srv/site", "/srv/site/compose.yaml, override.yml", "web")), {
    project: "site",
    service: "web",
    workdir: "/srv/site",
    configFiles: ["/srv/site/compose.yaml", "/srv/site/override.yml"],
  });
  assert.deepEqual(composeOf({ "com.docker.compose.service": "x" }), {});
  assert.deepEqual(composeOf({ [P]: "bare" }), { project: "bare" });
});

test("dk_list 带上 compose 信息; dk_compose 只读这个项目标签里的文件, 不存在, 没权限, 太大各给原因", async () => {
  const work = mkdtempSync(join(tmpdir(), "site-"));
  mkdirSync(join(work, "sub"));
  writeFileSync(join(work, "compose.yaml"), "services:\n  web:\n    image: nginx\n");
  writeFileSync(join(work, "locked.yml"), "secret: 1\n");
  chmodSync(join(work, "locked.yml"), 0o000);
  writeFileSync(join(work, "big.yml"), "x".repeat(COMPOSE_MAX_BYTES + 1));
  const files = ["compose.yaml", "missing.yml", "locked.yml", "big.yml", "sub"].map((f) => join(work, f)).join(",");
  const list = [
    { Id: "a1", Names: ["/site-web-1"], Image: "nginx", State: "running", Status: "Up", Labels: labels("site", work, files, "web") },
    { Id: "a2", Names: ["/site-db-1"], Image: "postgres", State: "exited", Status: "Exited", Labels: labels("site", work, join(work, "compose.yaml"), "db") },
    { Id: "b1", Names: ["/lonely"], Image: "redis", State: "running", Status: "Up", Labels: {} },
  ];
  const { sock, server, dir } = await fakeEngine(list, {});
  const sent: F[] = [];
  const dk = createDocker({ send: (f: F) => sent.push(f), sock });
  try {
    const r = await ask(dk, sent, { t: "dk_list" });
    assert.equal(r.available, true);
    assert.deepEqual(
      r.containers.map((c: F) => [c.name, c.project, c.service, c.workdir, c.configFiles?.length]),
      [
        ["site-web-1", "site", "web", work, 5],
        ["site-db-1", "site", "db", work, 1],
        ["lonely", undefined, undefined, undefined, undefined],
      ],
    );
    const c = await ask(dk, sent, { t: "dk_compose", project: "site" });
    const byName = Object.fromEntries(c.files.map((f: F) => [f.path.slice(work.length + 1), f]));
    assert.deepEqual(Object.keys(byName), ["compose.yaml", "missing.yml", "locked.yml", "big.yml", "sub"]);
    assert.equal(byName["compose.yaml"].text, "services:\n  web:\n    image: nginx\n");
    assert.match(byName["missing.yml"].err, /不存在/);
    // root 跑测试时权限位不起作用, 能读到也算对
    if (process.getuid?.() !== 0) assert.match(byName["locked.yml"].err, /没有权限/);
    assert.match(byName["big.yml"].err, /超过 64 KB/);
    assert.match(byName["sub"].err, /不是普通文件/);
    const none = await ask(dk, sent, { t: "dk_compose", project: "nope", id: "x" });
    assert.deepEqual(none.files, []);
  } finally {
    server.close();
    chmodSync(join(work, "locked.yml"), 0o600);
    rmSync(work, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dk_inspect: 环境变量, 重启策略, 网络, 启动时刻, 健康状态", async () => {
  const j = {
    Config: { Env: ["PATH=/usr/bin", "TZ=Asia/Shanghai"] },
    HostConfig: { RestartPolicy: { Name: "on-failure", MaximumRetryCount: 3 } },
    NetworkSettings: { Networks: { site_default: { IPAddress: "172.18.0.2" }, host: {} } },
    State: { StartedAt: "2026-12-01T08:00:00Z", Health: { Status: "healthy" } },
  };
  assert.deepEqual(toInspect(j), {
    env: ["PATH=/usr/bin", "TZ=Asia/Shanghai"],
    restart: "on-failure:3",
    networks: [{ name: "site_default", ip: "172.18.0.2" }, { name: "host" }],
    started: "2026-12-01T08:00:00Z",
    health: "healthy",
  });
  assert.deepEqual(toInspect({ State: { StartedAt: "0001-01-01T00:00:00Z" } }), { env: [], networks: [] });
  const { sock, server, dir } = await fakeEngine([], j);
  const sent: F[] = [];
  const dk = createDocker({ send: (f: F) => sent.push(f), sock });
  try {
    const r = await ask(dk, sent, { t: "dk_inspect", cid: "a1" });
    assert.equal(r.inspect.restart, "on-failure:3");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kind = dk 的会话不开 pty, 照样就绪与接回; 不能操作文件, 输入被忽略", () => {
  const sent: F[] = [];
  let spawned = 0;
  const terms = createTerminals((f: F) => sent.push(f), { spawnPty: () => (spawned++, {}) });
  try {
    terms.handle({ t: "term_open", sid: "d", cols: 80, rows: 24, kind: "dk" });
    const ready = sent.shift()!;
    assert.equal(ready.t, "term_ready");
    assert.equal(spawned, 0);
    terms.handle({ t: "term", sid: "d", d: "bHMK" });
    terms.handle({ t: "fs_list", sid: "d", id: "q", path: "~" });
    assert.deepEqual(sent.splice(0), [{ t: "fs_res", sid: "d", id: "q", err: "Docker 会话不能操作文件" }]);
    terms.handle({ t: "term_detach", sid: "d" });
    terms.handle({ t: "term_attach", sid: "d", resume: ready.resume, from: 0 });
    assert.equal(sent.shift()!.t, "term_ready");
  } finally {
    terms.stop();
  }
});
