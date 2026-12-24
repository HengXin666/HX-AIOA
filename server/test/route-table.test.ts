import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES } from "../src/api";
import { CTX_ROUTE_OPS } from "../src/ctx/route";
import { RouteTable, compilePath } from "../src/route-table";

type E = { method: string; path: string; re: RegExp };
const entry = (method: string, path: string): E => ({ method, path, re: compilePath(path) });
// 整表顺序扫: 改前的分发方式
const scan = (list: readonly E[], method: string, p: string) => list.find((r) => r.method === method && r.re.test(p)) ?? null;
// 每条模板造一条请求路径: 变量段填值, 再加几条打不中的
const sample = (path: string) => path.replace(/\{[^}]+\}/g, "v1");

function sameAsScan(list: readonly E[]): number {
  const t = new RouteTable(list);
  const paths = [...new Set(list.map((r) => sample(r.path))), "/api/v1/nope", "/api/v1", "/", "/api/v1/chats/x/y/z/w"];
  let n = 0;
  for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"])
    for (const p of paths) {
      assert.equal(t.find(m, p)?.route ?? null, scan(list, m, p), `${m} ${p}`);
      n++;
    }
  return n;
}

test("路由注册表: 内核路由与外接令牌路由, 分桶命中与整表顺序扫逐条一致", () => {
  assert.ok(ROUTES.length > 200);
  assert.ok(sameAsScan(ROUTES) > 500);
  sameAsScan(CTX_ROUTE_OPS.map((r) => entry(r.method, r.path)));
});

test("路由注册表: 第 3 段是变量或粘连变量的模板照样按登记顺序参与, 先登记的先命中", () => {
  const list = [entry("GET", "/api/v1/{any}/x"), entry("GET", "/api/v1/files/migrate"), entry("GET", "/api/v1/files/{id}"), entry("GET", "/api/v1/a{x}/close"), entry("GET", "/api/v1/abc/close")];
  const t = new RouteTable(list);
  assert.equal(t.find("GET", "/api/v1/files/x")?.route, list[0]);
  assert.equal(t.find("GET", "/api/v1/files/migrate")?.route, list[1]);
  assert.deepEqual(t.find("GET", "/api/v1/files/9")?.params, ["9"]);
  assert.equal(t.find("GET", "/api/v1/abc/close")?.route, list[3]);
  assert.equal(t.find("POST", "/api/v1/files/9"), null);
  sameAsScan(list);
});
