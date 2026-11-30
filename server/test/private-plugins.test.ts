import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// 私有源服务端插件 (#207): 发现, 校验, 生成登记表, 挂载
const lib = await import("../../tools/private-plugins-lib");
const FIXTURE = join(import.meta.dirname, "..", "..", "tools", "fixtures", "private-plugins");
const TENANCY = { audience: "all", data: "own" };

function source(plugins: Record<string, { manifest: Record<string, unknown>; entry?: boolean; code?: boolean }>): string {
  const dir = mkdtempSync(join(tmpdir(), "aioa-private-"));
  for (const [name, p] of Object.entries(plugins)) {
    mkdirSync(join(dir, name, ...(p.code === false ? [] : ["server"])), { recursive: true });
    writeFileSync(join(dir, name, "plugin.json"), JSON.stringify(p.manifest));
    if (p.entry !== false) writeFileSync(join(dir, name, "server", "plugin.ts"), "export default {};\n");
  }
  return dir;
}

test("发现: 只收 server: true 且带 server/ 的插件; 只有清单的, 代码在主仓的跳过", () => {
  const src = source({
    "a.srv": { manifest: { id: "a.srv", server: true, tenancy: TENANCY } },
    "a.decl": { manifest: { id: "a.decl" }, entry: false },
    "a.main": { manifest: { id: "a.main", server: true, tenancy: TENANCY }, entry: false, code: false },
  });
  const { found, errors } = lib.discover([src]);
  assert.deepEqual(errors, []);
  assert.deepEqual(found.map((f) => f.id), ["a.srv"]);
});

test("校验: 目录名与 id 不一致, 缺入口, 缺 tenancy, 跨源重复都报错", () => {
  const one = source({
    wrong: { manifest: { id: "a.other", server: true, tenancy: TENANCY } },
    "a.noentry": { manifest: { id: "a.noentry", server: true, tenancy: TENANCY }, entry: false },
    "a.noten": { manifest: { id: "a.noten", server: true } },
    "a.dup": { manifest: { id: "a.dup", server: true, tenancy: TENANCY } },
  });
  const two = source({ "a.dup": { manifest: { id: "a.dup", server: true, tenancy: TENANCY } } });
  const { found, errors } = lib.discover([one, two]);
  assert.deepEqual(found.map((f) => f.id), ["a.dup"]);
  assert.equal(errors.length, 4, errors.join("\n"));
});

test("没有私有源时生成空表, 公开构建不受影响", () => {
  assert.match(lib.renderProtocol([]), /PRIVATE_L2A = \[\] as const;[\s\S]*PRIVATE_L2A_TENANCY = \{\} as const;/);
  assert.match(lib.renderRegistry([]), /PRIVATE_SERVER_PLUGINS = \{\} as const;/);
  assert.deepEqual(lib.sourcesOf(mkdtempSync(join(tmpdir(), "aioa-root-")), ""), []);
});

test("挂载: 只拷清单与 server/, 生成的登记表引用挂载目录, 单测按挂载路径找", () => {
  const root = mkdtempSync(join(tmpdir(), "aioa-root-"));
  mkdirSync(join(root, "protocol", "src", "v1"), { recursive: true });
  const { found, errors } = lib.discover(lib.sourcesOf(root, FIXTURE));
  assert.deepEqual(errors, []);
  lib.mount(root, found);
  const reg = readFileSync(join(root, lib.REGISTRY_GEN), "utf8");
  assert.match(reg, /import p0 from "\.\/fixture\.demo\/server\/plugin";/);
  assert.match(readFileSync(join(root, lib.PROTOCOL_GEN), "utf8"), /"fixture\.demo": \{"audience":"all","data":"own"\}/);
  assert.ok(existsSync(join(root, lib.MOUNT, "fixture.demo", "plugin.json")));
  assert.deepEqual(lib.testsOf(root), [join("src", "private", "fixture.demo", "server", "test", "demo.test.ts")]);
});
