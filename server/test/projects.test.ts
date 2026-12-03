import assert from "node:assert/strict";
import { test } from "node:test";

const { parseProjectTree, parseProjectStars, migrateChatFolders, projectOf, childrenOf, placeOf, DM_PROJECT } = await import("@hx-aioa/protocol");
type Tree = Exclude<ReturnType<typeof parseProjectTree>, string>;

// 项目 → 域 → 群 (#259): 共享树的校验, 查询与老 chatFolders 迁移
const base = {
  v: 1,
  projects: [
    { id: "j:a", name: " 主站 " },
    { id: "j:b", name: "副站" },
  ],
  domains: [
    { id: "d:fe", name: "前端", parent: "j:a" },
    { id: "d:ui", name: "界面", parent: "d:fe" },
  ],
  at: { g1: "j:a", g2: "d:fe", g3: "d:ui" },
};

function ok(raw: unknown): Tree {
  const t = parseProjectTree(raw);
  assert.ok(typeof t !== "string", String(t));
  return t;
}

test("projects: 形状不对报错", () => {
  assert.match(String(parseProjectTree([])), /对象/);
  assert.match(String(parseProjectTree({ v: 1, stars: [] })), /不认识的键/);
  assert.match(String(parseProjectTree({ v: 2 })), /v 必须是 1/);
  assert.match(String(parseProjectTree({ v: 1, projects: [{ id: "x", name: "a" }] })), /项目 id/);
  assert.match(String(parseProjectTree({ v: 1, projects: [{ id: "j:a", name: " " }] })), /名字/);
  assert.match(
    String(
      parseProjectTree({
        v: 1,
        projects: [
          { id: "j:a", name: "a" },
          { id: "j:a", name: "b" },
        ],
      }),
    ),
    /项目重复/,
  );
  assert.match(String(parseProjectTree({ ...base, domains: [...base.domains, { id: "d:fe", name: "又一个", parent: "j:b" }] })), /域重复/);
  assert.match(String(parseProjectTree({ v: 1, projects: Array.from({ length: 51 }, (_, i) => ({ id: `j:p${i}`, name: "p" })) })), /项目最多/);
});

test("projects: 缺省补全, 名字去空白, 正常树原样保留", () => {
  assert.deepEqual(ok({ v: 1 }), { v: 1, projects: [], domains: [], at: {} });
  const t = ok(base);
  assert.equal(t.projects[0]?.name, "主站");
  assert.deepEqual(
    t.domains.map((d) => [d.id, d.parent]),
    [
      ["d:fe", "j:a"],
      ["d:ui", "d:fe"],
    ],
  );
  assert.deepEqual(t.at, base.at);
});

test("projects: 域成环拒绝", () => {
  const cyc = {
    v: 1,
    projects: [{ id: "j:a", name: "a" }],
    domains: [
      { id: "d:x", name: "x", parent: "d:y" },
      { id: "d:y", name: "y", parent: "d:x" },
    ],
  };
  assert.match(String(parseProjectTree(cyc)), /成环/);
  assert.match(String(parseProjectTree({ v: 1, domains: [{ id: "d:x", name: "x", parent: "d:x" }] })), /成环/);
});

test("projects: 断父的域挂回 order 指明的项目顶层, 项目不明连同子域一起丢", () => {
  const t = ok({
    ...base,
    domains: [
      { id: "d:fe", name: "前端", parent: "d:gone" },
      { id: "d:ui", name: "界面", parent: "d:fe" },
      { id: "d:ops", name: "运维", parent: "j:gone" },
      { id: "d:sub", name: "子", parent: "d:ops" },
    ],
    at: { g1: "d:ops", g2: "d:sub", g3: "d:ui" },
    order: { "j:b": ["d:fe"] },
  });
  assert.deepEqual(
    t.domains.map((d) => [d.id, d.parent]),
    [
      ["d:fe", "j:b"],
      ["d:ui", "d:fe"],
    ],
  );
  assert.deepEqual(t.at, { g3: "d:ui" });
  assert.equal(projectOf(t, "d:ui"), "j:b");
});

test("projects: 私聊不能放进项目, 私聊项目不能存也不能当父", () => {
  assert.match(String(parseProjectTree({ ...base, at: { "dm:u1:u2": "j:a" } })), /私聊不能放进项目/);
  assert.match(String(parseProjectTree({ ...base, at: { g9: DM_PROJECT } })), /私聊项目/);
  assert.match(String(parseProjectTree({ v: 1, projects: [{ id: DM_PROJECT, name: "私聊" }] })), /内置/);
  assert.match(String(parseProjectTree({ v: 1, domains: [{ id: "d:x", name: "x", parent: DM_PROJECT }] })), /parent/);
});

test("projects: 指向不存在项目或域的群丢掉, 一个群只在一处", () => {
  const t = ok({ ...base, at: { g1: "j:a", g2: "d:nope", g3: "j:nope" } });
  assert.deepEqual(t.at, { g1: "j:a" });
  assert.equal(placeOf(t, "g2"), null);
  assert.match(String(parseProjectTree({ ...base, at: { g1: "x:1" } })), /at 的值/);
});

test("projects: order 只留真正的子节点, childrenOf 先按 order 再补没列到的", () => {
  const t = ok({ ...base, at: { ...base.at, g4: "j:a", g5: "j:a" }, order: { "j:a": ["g5", "g2", "g5", "d:fe", "gone"], "d:gone": ["g1"] } });
  assert.deepEqual(t.order, { "j:a": ["g5", "d:fe"] });
  assert.deepEqual(childrenOf(t, "j:a"), ["g5", "d:fe", "g1", "g4"]);
  assert.deepEqual(childrenOf(t, "d:fe"), ["d:ui", "g2"]);
  assert.deepEqual(childrenOf(t, "j:b"), []);
});

test("projects: projectOf 沿父链到项目, placeOf 私聊归私聊项目, 未放的为 null", () => {
  const t = ok(base);
  assert.equal(projectOf(t, "d:ui"), "j:a");
  assert.equal(projectOf(t, "j:b"), "j:b");
  assert.equal(projectOf(t, "d:none"), null);
  assert.equal(projectOf(t, DM_PROJECT), DM_PROJECT);
  assert.equal(placeOf(t, "g3"), "d:ui");
  assert.equal(placeOf(t, "dm:u1:u2"), DM_PROJECT);
  assert.equal(placeOf(t, "g404"), null);
  assert.equal(placeOf(t, "constructor"), null);
});

test("migrateChatFolders: 一个默认项目, 不建域, 群平铺, 重复取第一次, 跳过私聊", () => {
  const t = migrateChatFolders([{ name: "工作", groups: ["g1", "g2", "dm:u1:u2"] }, { name: "生活", groups: ["g2", "g3"] }, { name: "坏的" }, "x"]);
  assert.deepEqual(t.projects, [{ id: "j:main", name: "我的项目" }]);
  assert.deepEqual(t.domains, []);
  assert.deepEqual(t.at, { g1: "j:main", g2: "j:main", g3: "j:main" });
  assert.deepEqual(childrenOf(t, "j:main"), ["g1", "g2", "g3"]);
  assert.deepEqual(parseProjectTree(t), t);
  assert.deepEqual(migrateChatFolders(undefined), { v: 1, projects: [{ id: "j:main", name: "我的项目" }], domains: [], at: {} });
});

test("projectStars: 去重保序, 形状与数量校验", () => {
  assert.deepEqual(parseProjectStars(["j:a", "g1", "j:a", "d:x"]), ["j:a", "g1", "d:x"]);
  assert.match(String(parseProjectStars("j:a")), /数组/);
  assert.match(String(parseProjectStars([""])), /数组/);
  assert.match(String(parseProjectStars(Array.from({ length: 201 }, (_, i) => `g${i}`))), /最多/);
});
