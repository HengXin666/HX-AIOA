import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { API_V1, type DomainMigrationRunView, type DomainMigrationView } from "@hx-aioa/protocol";
import { CONVERGE_ROUTES } from "../src/converge/api";
import { MIGRATE_RUNS_KEY, migrationRuns, planDomainMigration, stepWriter } from "../src/converge/migrate";
import { ApiFail } from "../src/http";
import { call, ownerWho } from "./chat-core";
import { TEAM, projectCore } from "./project-kit";

// #2541: 域迁成项目真正写库 (接 #2515 的计划): dry-run 不写, apply 须带步数确认, 失败自动回滚, 记录可回滚
async function setup() {
  const t = projectCore();
  const kv = new Map<string, unknown>();
  Object.assign(t.core, { config: { storage: { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } } });
  const p1 = await t.project("u_wa", { name: "产品", access: "invite" });
  t.projects.joinProject(p1, "u_in", "member");
  const d1 = (await t.req("u_wa", "POST", `/projects/${p1}/domains`, { name: "前端" })).body.domain as { id: string };
  t.projects.patchDomain(d1.id, { icon: "emoji:🎨" });
  const chat = async (title: string, domain?: string) => ((await t.req("u_wa", "POST", "/chats", { title, project: p1, ...(domain ? { domain } : {}) })).body.chat as { channel: string }).channel;
  const c1 = await chat("设计", d1.id);
  const c2 = await chat("样式", d1.id);
  const c3 = await chat("杂项");
  // u_in 把域设成免打扰, 又把 c2 自己设成全部提醒; u_wa 给域打了星标
  t.projects.setNotify("u_in", `d:${d1.id}`, "mute");
  t.projects.setNotify("u_in", c2, "all");
  await t.core.projectFeed.setStars("u_wa", [{ k: "domain", id: d1.id }, { k: "chat", id: c3 }]);
  const api = async (method: string, path: string, body?: unknown, who = ownerWho) => {
    try {
      return await call(t.core, CONVERGE_ROUTES, who, method, API_V1 + path, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    }
  };
  return { t, kv, p1, d1: d1.id, c1, c2, c3, api };
}

const snapshot = async (x: Awaited<ReturnType<typeof setup>>) => ({
  projects: x.t.projects.projects(TEAM).map((p) => p.id).sort(),
  domains: x.t.projects.domains([x.p1]),
  places: x.t.projects.places(x.t.projects.projects().map((p) => p.id)).filter((p) => [x.c1, x.c2, x.c3].includes(p.channel)),
  notify: x.t.projects.notifyRows([`d:${x.d1}`, x.c1, x.c2, x.c3]),
  stars: await x.t.core.projectFeed.stars("u_wa"),
});

test("GET 计划只读: 数量, 每域一行, 步数; 不写库也不留记录; 只有主人能看", async () => {
  const x = await setup();
  const before = await snapshot(x);
  const r = await x.api("GET", "/converge/migrate");
  assert.equal(r.status, 200);
  const v = r.body as unknown as DomainMigrationView;
  assert.deepEqual(v.plan.counts, { domains: 1, projects: 1, chats: 2, notifies: 1, stars: 1 });
  assert.deepEqual(v.plan.byDomain.map((d) => [d.name, d.project, d.workspace, d.chats]), [["前端", x.p1, TEAM, 2]]);
  assert.match(v.line, /域 1 个 → 新项目 1 个, 搬群 2 个/);
  assert.deepEqual(v.runs, []);
  assert.deepEqual(await snapshot(x), before);
  assert.equal(x.kv.has(MIGRATE_RUNS_KEY), false);
  assert.ok(CONVERGE_ROUTES.filter((r) => r.re.test(`${API_V1}/converge/migrate`)).every((r) => r.need === "owner"));
});

test("POST 不带 apply: true 或步数对不上不写库", async () => {
  const x = await setup();
  const before = await snapshot(x);
  const steps = (await planDomainMigration(x.t.core, "owner")).steps.length;
  assert.equal((await x.api("POST", "/converge/migrate", { steps })).status, 400);
  assert.equal((await x.api("POST", "/converge/migrate", { apply: true, steps: steps + 1 })).status, 409);
  assert.deepEqual(await snapshot(x), before);
  assert.deepEqual(await migrationRuns(x.t.core), []);
});

test("apply: 同工作区新项目 (访问方式, 成员, 图标同原项目), 群搬过去, 域提醒下放到群且群自设的不盖, 星标改指项目, 原域删掉; 回滚全部回原样", async () => {
  const x = await setup();
  const before = await snapshot(x);
  const steps = (await planDomainMigration(x.t.core, "owner")).steps.length;
  const r = await x.api("POST", "/converge/migrate", { apply: true, steps });
  assert.equal(r.status, 200);
  const run = r.body.run as DomainMigrationRunView;
  assert.deepEqual([run.state, run.applied, run.total, run.undoSteps], ["applied", steps, steps, steps]);
  const np = x.t.projects.projects(TEAM).find((p) => p.name === "前端");
  assert.ok(np && np.id !== x.p1);
  assert.deepEqual([np.access, np.status, np.icon], ["invite", "active", "emoji:🎨"]);
  assert.deepEqual(x.t.projects.projectMembers(np.id).map((m) => [m.member, m.role]).sort(), x.t.projects.projectMembers(x.p1).map((m) => [m.member, m.role]).sort());
  assert.deepEqual([x.c1, x.c2].map((c) => x.t.projects.placeOf(c)), [{ channel: x.c1, project: np.id, ord: 0 }, { channel: x.c2, project: np.id, ord: 1 }]);
  assert.equal(x.t.projects.placeOf(x.c3)?.project, x.p1);
  assert.deepEqual(x.t.projects.domains([x.p1]), []);
  assert.equal(x.t.projects.notifyMode("u_in", x.c1), "mute");
  assert.equal(x.t.projects.notifyMode("u_in", x.c2), "all");
  assert.equal(x.t.projects.notifyMode("u_in", `d:${x.d1}`), undefined);
  assert.deepEqual(await x.t.core.projectFeed.stars("u_wa"), [{ k: "project", id: np.id }, { k: "chat", id: x.c3 }]);
  // 再看计划已经没有要迁的域, 再点执行 400
  assert.equal(((await x.api("GET", "/converge/migrate")).body as unknown as DomainMigrationView).plan.steps.length, 0);
  assert.equal((await x.api("POST", "/converge/migrate", { apply: true, steps })).status, 400);
  const back = await x.api("POST", "/converge/migrate/rollback");
  assert.equal(back.status, 200);
  assert.deepEqual([(back.body.run as DomainMigrationRunView).state, (back.body.run as DomainMigrationRunView).undoSteps], ["rolled_back", 0]);
  assert.deepEqual(await snapshot(x), before);
  assert.equal((await x.api("POST", "/converge/migrate/rollback")).status, 400);
});

test("中途某步失败: 已做的自动倒序回滚, 记录写明失败与回滚步数, 数据回原样", async () => {
  const x = await setup();
  const before = await snapshot(x);
  const plan = await planDomainMigration(x.t.core, "owner");
  // 让星标那一步写挂
  const feed = x.t.core.projectFeed;
  const orig = feed.setStars.bind(feed);
  let armed = true;
  feed.setStars = async (uid, stars) => {
    if (armed) {
      armed = false;
      throw new Error("KV 写挂了");
    }
    return orig(uid, stars);
  };
  const r = await x.api("POST", "/converge/migrate", { apply: true, steps: plan.steps.length });
  const run = r.body.run as DomainMigrationRunView;
  const at = plan.steps.findIndex((s) => s.op === "star.retarget");
  assert.deepEqual([run.state, run.applied, run.rolledBack, run.error, run.undoSteps], ["failed", at, at, "KV 写挂了", 0]);
  assert.deepEqual(await snapshot(x), before);
});

test("回滚步骤可重复执行: 写库中途实例没了 (记录停在 applying) 也能按整份回滚收回", async () => {
  const x = await setup();
  const before = await snapshot(x);
  const plan = await planDomainMigration(x.t.core, "owner");
  const write = stepWriter(x.t.core);
  for (const s of plan.steps.slice(0, 3)) await write(s);
  x.kv.set(MIGRATE_RUNS_KEY, [{ id: "mr_x", at: 1, by: "owner", state: "applying", counts: plan.counts, total: plan.steps.length, applied: 0, rolledBack: 0, undo: plan.rollback }]);
  const back = await x.api("POST", "/converge/migrate/rollback");
  assert.equal((back.body.run as DomainMigrationRunView).state, "rolled_back");
  assert.deepEqual(await snapshot(x), before);
});

test("脚本 tools/converge-migrate.mjs: 默认 dry-run 只打数量, --apply 写库, --rollback 回滚", async () => {
  const x = await setup();
  const before = await snapshot(x);
  const srv = createServer((req, res) => {
    let raw = "";
    req.on("data", (b) => (raw += b));
    req.on("end", () => {
      void x.api(req.method ?? "GET", (req.url ?? "").replace(API_V1, ""), raw ? JSON.parse(raw) : undefined).then((r) => {
        res.writeHead(r.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(r.body));
      });
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const env = { ...process.env, AIOA_SERVER: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, AIOA_TOKEN: "t" };
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [fileURLToPath(new URL("../../tools/converge-migrate.mjs", import.meta.url)), ...args], { env });
  try {
    const dry = await run();
    assert.match(dry.stdout, /域 1 个 → 新项目 1 个, 搬群 2 个/);
    assert.deepEqual(await snapshot(x), before);
    assert.match((await run("--apply")).stdout, /已迁: 写库 \d+\/\d+ 步/);
    assert.ok(x.t.projects.projects(TEAM).some((p) => p.name === "前端"));
    assert.match((await run("--rollback")).stdout, /回滚: 已回滚 \d+ 步/);
    assert.deepEqual(await snapshot(x), before);
  } finally {
    srv.close();
  }
});
