// 路由机制收成注册表 (#1194 H7 第 1 项): 公开入口表与 ctx WS 判定, 对照改前手写分发逐条一致
import assert from "node:assert/strict";
import { test } from "node:test";
import * as protocol from "@hx-aioa/protocol";
import { PATH_CLOUD_AGENT_HOOK, PATH_CTX_LISTEN, PATH_GITHUB_TRACKED, PATH_CTX_STREAM, PATH_HOOKS, PATH_HXOA_PUSH, PATH_WORKFLOW_REVIEW } from "@hx-aioa/protocol";
import { PUBLIC_TABLE } from "../src/api";
import { isCtxWs } from "../src/ctx/route";
import { compilePath } from "../src/route-table";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const FILLS = ["x", "a%2Fb", "1"];

// 语料: 协议里全部路径常量 ({x} 换成样例), 加上尾斜杠, 多一段, 少一段的变体
function corpus(): string[] {
  const out = new Set<string>(["/", "/api/v1", "/api/v1/hooks", "/api/v1/hooks/a", "/api/v1/hooks/a/b/c", "/api/v1/hooks/gh/k1", "/api/v1/hooks/a%2Fb/x", "/api/v1/workflow/review/", "/api/v1/ctx/listen/", "/api/v1/ctx/stream/x"]);
  for (const v of Object.values(protocol)) {
    if (typeof v !== "string" || !v.startsWith("/api/")) continue;
    for (const f of FILLS) {
      const p = v.replace(/\{[^}]+\}/g, f);
      for (const q of [p, `${p}/`, `${p}/extra`, p.slice(0, p.lastIndexOf("/")) || "/"]) out.add(q);
    }
  }
  return [...out];
}

// 改前 api.ts handleHttp 开头的四段手写分发, 原样搬来当基准
const HOOK_RE = compilePath(`${PATH_HOOKS}/{source}/{secret}`);
const CLOUD_RE = compilePath(PATH_CLOUD_AGENT_HOOK);
const HXOA_RE = compilePath(PATH_HXOA_PUSH);
function before(method: string, path: string): string | null {
  const hook = HOOK_RE.exec(path);
  if (hook && method === "POST") return `hook ${hook[1] ?? ""} ${hook[2] ?? ""}`;
  const cloud = CLOUD_RE.exec(path);
  if (cloud && method === "POST") return `cloud ${cloud[1] ?? ""}`;
  const hxoa = HXOA_RE.exec(path);
  if (hxoa && method === "POST") return `hxoa ${decodeURIComponent(hxoa[1] ?? "")}`;
  if (method === "POST" && path === PATH_WORKFLOW_REVIEW) return "workflow";
  // #1376 新增: 只有 GET 是公开签名读, PUT 照旧进内核表
  if (method === "GET" && path === PATH_GITHUB_TRACKED) return "tracked";
  return null;
}
const NAME = new Map<string, (p: string[]) => string>([
  [`${PATH_HOOKS}/{source}/{secret}`, (p) => `hook ${p[0] ?? ""} ${p[1] ?? ""}`],
  [PATH_CLOUD_AGENT_HOOK, (p) => `cloud ${p[0] ?? ""}`],
  [PATH_HXOA_PUSH, (p) => `hxoa ${decodeURIComponent(p[0] ?? "")}`],
  [PATH_WORKFLOW_REVIEW, () => "workflow"],
  [PATH_GITHUB_TRACKED, () => "tracked"],
]);
function after(method: string, path: string): string | null {
  const hit = PUBLIC_TABLE.find(method, path);
  return hit ? NAME.get(hit.route.path)!(hit.params) : null;
}

test("公开入口: 注册表命中的入口与参数, 与改前四段手写分发 (加 #1376 的签名读关注清单) 逐条一致", () => {
  const paths = corpus();
  const seen = new Set<string>();
  for (const path of paths)
    for (const m of METHODS) {
      const want = before(m, path);
      assert.equal(after(m, path), want, `${m} ${path}`);
      if (want) seen.add(want.split(" ")[0]!);
    }
  assert.ok(paths.length > 1000, `语料 ${paths.length} 条`);
  assert.deepEqual([...seen].sort(), ["cloud", "hook", "hxoa", "tracked", "workflow"], "五个入口都要覆盖到");
});

test("ctx WS 判定: 从 ctx 路由表的 ws 标记读, 与改前 pathname === listen / stream 逐条一致", () => {
  for (const path of corpus()) {
    const url = new URL(`https://a${path}?token=hxc_x`);
    assert.equal(isCtxWs(url), url.pathname === PATH_CTX_LISTEN || url.pathname === PATH_CTX_STREAM, path);
  }
  assert.ok(isCtxWs(new URL(`https://a${PATH_CTX_LISTEN}`)));
  assert.ok(isCtxWs(new URL(`https://a${PATH_CTX_STREAM}?room=1`)));
});
