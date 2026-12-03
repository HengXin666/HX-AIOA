#!/usr/bin/env node
// 用真 mihomo 数上游连接: 测速碰了几个节点, 并发与重载后 hysteria2 节点占几个 UDP 套接字 (#258)
// 用法: MIHOMO=mihomo node tools/proxy-upstream-check.mjs
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import http from "node:http";

const MIHOMO = process.env.MIHOMO || "mihomo";
const NODES = 8;
const CONCURRENT = 20;
const HOLD_MS = 800;
const RELOAD_WAIT_MS = 5000;
const HOST = "127.0.0.1";
const SECRET = "check";
const HY2_PASS = "check-pass";
const base = 20000 + Math.floor(Math.random() * 20000);
const port = {
  mixed: base,
  ctl: base + 1,
  hy2: base + 2,
  ctlSrv: base + 3,
  http: base + 4,
  socks: base + 10,
};
const dir = mkdtempSync(join(tmpdir(), "proxy-upstream-check-"));
const procs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 每个假节点是一个 SOCKS5 服务, 记下被连了几次, 不管目标是谁都直接回 204
const hits = Array(NODES).fill(0);
function socksNode(i) {
  return net
    .createServer((s) => {
      hits[i]++;
      let stage = 0;
      let buf = Buffer.alloc(0);
      s.on("error", () => {});
      s.on("data", (d) => {
        buf = Buffer.concat([buf, d]);
        if (stage === 0 && buf.length >= 2 && buf.length >= 2 + buf[1]) {
          buf = buf.subarray(2 + buf[1]);
          s.write(Buffer.from([5, 0]));
          stage = 1;
        }
        if (stage === 1 && buf.length >= 5) {
          const len = buf[3] === 1 ? 10 : buf[3] === 4 ? 22 : 7 + buf[4];
          if (buf.length < len) return;
          buf = buf.subarray(len);
          s.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          stage = 2;
        }
        if (stage === 2 && buf.includes("\r\n\r\n")) {
          stage = 3;
          setTimeout(
            () =>
              s.end(
                "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
              ),
            HOLD_MS,
          );
        }
      });
    })
    .listen(port.socks + i, HOST);
}

function run(args) {
  const p = spawn(MIHOMO, args, { stdio: ["ignore", "pipe", "pipe"] });
  p.log = "";
  p.stdout.on("data", (d) => {
    p.log += d;
  });
  p.stderr.on("data", (d) => {
    p.log += d;
  });
  procs.push(p);
  return p;
}

async function api(ctl, method, path, body) {
  const res = await fetch(`http://${HOST}:${ctl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${SECRET}`,
      "Content-Type": "application/json",
    },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function waitPort(p) {
  for (let i = 0; i < 100; i++) {
    const ok = await new Promise((r) =>
      net
        .connect(p, HOST)
        .on("connect", function () {
          this.destroy();
          r(true);
        })
        .on("error", () => r(false)),
    );
    if (ok) return;
    await sleep(100);
  }
  throw new Error(`端口 ${p} 没起来`);
}

function viaProxy(target) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: HOST,
        port: port.mixed,
        method: "GET",
        path: target,
        agent: false,
        headers: { Host: new URL(target).host },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      },
    );
    req.on("error", (e) => resolve(e.code));
    req.end();
  });
}

function udpSockets(pid) {
  const out = execFileSync("ss", ["-uanpH"], { encoding: "utf8" });
  return out.split("\n").filter((l) => l.includes(`pid=${pid},`)).length;
}

const reset = () => hits.fill(0);
const touched = () => hits.filter((n) => n > 0).length;
const results = [];
function check(name, ok, detail) {
  results.push(ok);
  console.log(`${ok ? "通过" : "失败"} ${name}: ${detail}`);
}

async function main() {
  for (let i = 0; i < NODES; i++) socksNode(i);
  http
    .createServer((_, res) =>
      setTimeout(() => {
        res.statusCode = 204;
        res.end();
      }, HOLD_MS),
    )
    .listen(port.http, HOST);

  const srvDir = join(dir, "srv");
  execFileSync("mkdir", ["-p", srvDir]);
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      join(srvDir, "key.pem"),
      "-out",
      join(srvDir, "cert.pem"),
    ],
    { stdio: "ignore" },
  );
  writeFileSync(
    join(srvDir, "config.yaml"),
    [
      `external-controller: ${HOST}:${port.ctlSrv}`,
      `secret: '${SECRET}'`,
      "log-level: warning",
      "listeners:",
      "  - name: hy2-in",
      "    type: hysteria2",
      `    listen: ${HOST}`,
      `    port: ${port.hy2}`,
      "    users:",
      `      u1: '${HY2_PASS}'`,
      `    certificate: ${join(srvDir, "cert.pem")}`,
      `    private-key: ${join(srvDir, "key.pem")}`,
      "rules:",
      "  - MATCH,DIRECT",
      "",
    ].join("\n"),
  );
  run(["-d", srvDir, "-f", join(srvDir, "config.yaml")]);

  // 客户端配置与 ProxyCore.buildConfig 同形: 文件 provider + select 组 PROXY + MATCH
  const nodes = Array.from(
    { length: NODES },
    (_, i) =>
      `  - {name: n${i}, type: socks5, server: ${HOST}, port: ${port.socks + i}}`,
  );
  nodes.push(
    `  - {name: hy2, type: hysteria2, server: ${HOST}, port: ${port.hy2}, password: '${HY2_PASS}', sni: localhost, skip-cert-verify: true}`,
  );
  execFileSync("mkdir", ["-p", join(dir, "providers")]);
  writeFileSync(
    join(dir, "providers", "sub.yaml"),
    ["proxies:", ...nodes, ""].join("\n"),
  );
  writeFileSync(
    join(dir, "config.yaml"),
    [
      `mixed-port: ${port.mixed}`,
      `bind-address: ${HOST}`,
      "allow-lan: false",
      "mode: rule",
      "log-level: warning",
      `external-controller: ${HOST}:${port.ctl}`,
      `secret: '${SECRET}'`,
      "proxy-providers:",
      "  sub:",
      "    type: file",
      "    path: ./providers/sub.yaml",
      "proxy-groups:",
      "  - name: PROXY",
      "    type: select",
      "    use: [sub]",
      "rules:",
      "  - MATCH,PROXY",
      "",
    ].join("\n"),
  );
  const client = run(["-d", dir, "-f", join(dir, "config.yaml")]);
  await waitPort(port.mixed);
  await waitPort(port.ctl);
  await waitPort(port.ctlSrv);
  const baseline = udpSockets(client.pid);

  const testUrl = encodeURIComponent(
    `http://${HOST}:${port.http}/generate_204`,
  );
  const q = `url=${testUrl}&timeout=3000`;

  reset();
  const group = await api(port.ctl, "GET", `/group/PROXY/delay?${q}`);
  check(
    "旧: 组测速 /group/PROXY/delay",
    touched() === NODES && "hy2" in (group.json || {}),
    `碰了 ${touched()}/${NODES} 个 SOCKS 节点, 外加 hysteria2: ${"hy2" in (group.json || {})} (每个节点各建一次上游会话, 这就是问题)`,
  );

  reset();
  const one = await api(
    port.ctl,
    "GET",
    `/providers/proxies/sub/n3/healthcheck?${q}`,
  );
  check(
    "新: 单节点测速 /providers/proxies/sub/n3/healthcheck",
    touched() === 1 && hits[3] > 0,
    `碰了 ${touched()} 个节点, 延迟 ${one.json?.delay} ms`,
  );

  reset();
  await api(port.ctl, "PUT", "/proxies/PROXY", { name: "n0" });
  const socksCodes = await Promise.all(
    Array.from({ length: CONCURRENT }, () =>
      viaProxy(`http://${HOST}:${port.http}/x`),
    ),
  );
  check(
    "对照: socks5 节点并发",
    hits[0] === CONCURRENT && touched() === 1,
    `${CONCURRENT} 个并发请求, 节点 n0 收到 ${hits[0]} 条 TCP (无 mux 协议每条流一条), 其他节点 ${touched() - 1} 个, 状态 ${[...new Set(socksCodes)]}`,
  );

  await api(port.ctl, "PUT", "/proxies/PROXY", { name: "hy2" });
  const before = baseline;
  const hyCodes = await Promise.all(
    Array.from({ length: CONCURRENT }, () =>
      viaProxy(`http://${HOST}:${port.http}/y`),
    ),
  );
  const during = udpSockets(client.pid);
  check(
    "hysteria2 并发",
    during - before === 1 && hyCodes.every((c) => c === 204),
    `${CONCURRENT} 个并发请求时客户端内核 UDP 套接字 ${before} (启动时) -> ${during} (一条 QUIC 承载全部), 状态 ${[...new Set(hyCodes)]}`,
  );

  // 热重载不关旧的 hysteria2 会话: 一个内核同时占两个上游会话, 所以 ProxyCore 不再用它
  await api(port.ctl, "PUT", "/configs?force=true", {
    path: join(dir, "config.yaml"),
  });
  await api(port.ctl, "PUT", "/proxies/PROXY", { name: "hy2" });
  await Promise.all(
    Array.from({ length: CONCURRENT }, () =>
      viaProxy(`http://${HOST}:${port.http}/z`),
    ),
  );
  await sleep(RELOAD_WAIT_MS);
  const reloaded = udpSockets(client.pid);
  check(
    "旧: 热重载 PUT /configs",
    reloaded - before === 2,
    `重载 ${RELOAD_WAIT_MS / 1000}s 后 UDP 套接字 ${reloaded} (启动时 ${before}), 旧会话没关`,
  );

  // 新: 先结束旧进程再起新的, 新内核只有一条会话, 旧内核的全没了
  client.kill();
  await new Promise((r) => client.once("exit", r));
  await sleep(200);
  const fresh = run(["-d", dir, "-f", join(dir, "config.yaml")]);
  await waitPort(port.mixed);
  await waitPort(port.ctl);
  const freshBase = udpSockets(fresh.pid);
  await api(port.ctl, "PUT", "/proxies/PROXY", { name: "hy2" });
  const codes = await Promise.all(
    Array.from({ length: CONCURRENT }, () =>
      viaProxy(`http://${HOST}:${port.http}/r`),
    ),
  );
  const after = udpSockets(fresh.pid);
  check(
    "新: 结束旧内核再启动",
    udpSockets(client.pid) === 0 &&
      after - freshBase === 1 &&
      codes.every((c) => c === 204),
    `旧进程 UDP ${udpSockets(client.pid)}, 新进程 ${CONCURRENT} 个并发后 UDP ${freshBase} -> ${after}, 状态 ${[...new Set(codes)]}`,
  );
}

main()
  .catch((e) => {
    console.error("出错:", e.message);
    results.push(false);
  })
  .finally(() => {
    if (!results.every(Boolean))
      procs.forEach((p, i) =>
        console.log(`内核 ${i} 日志:`, p.log.split("\n").slice(-8).join("\n")),
      );
    procs.forEach((p) => p.kill());
    rmSync(dir, { recursive: true, force: true });
    const ok = results.length > 0 && results.every(Boolean);
    console.log(ok ? "全部通过" : "有失败项");
    process.exit(ok ? 0 : 1);
  });
