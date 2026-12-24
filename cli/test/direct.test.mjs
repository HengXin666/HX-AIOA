// hxaioa direct: 直连 BotArk, 对 CF 零请求; 工作区与额度走本地缓存; 本地锁定标出不选; 没配密钥给指引; 文件 600
import assert from "node:assert/strict";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { KEY, fakeBotArk } from "./direct-fake.mjs";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

const PRIVATE = 0o600;
const WS_PATH = "/api/v1/workspace";
const LOCKED = "本地锁定 · 不选";
let cf;
let bot;
before(async () => {
  cf = await fakeServer(() => ({ json: {} }));
  bot = await fakeBotArk({
    "GET /api/v1/accounts/a404/quota": () => ({ status: 404, json: { error: { code: "not_found", message: "账号不存在" } } }),
  });
});
after(async () => {
  await cf.close();
  await bot.close();
});

const env = (extra = {}) => ({ HXAIOA_BOTARK_BASE: bot.base, HXAIOA_BOTARK_KEY: KEY, ...extra });
const go = (dir, args, extra, stdin) => run(dir, cf.base, ["direct", ...args], env(extra), stdin);
const count = (from, method, path) => bot.reqs.slice(from).filter((r) => r.method === method && (typeof path === "string" ? r.path === path : path.test(r.path))).length;
const clean = (r) => {
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY), "输出里出现了密钥");
  assert.equal(cf.reqs.length, 0, "直连命令打了 CF");
};
const mode = (p) => statSync(p).mode & 0o777;

test("没配密钥: 一句中文指引, 退出码非零, 两个假服务都没收到请求", async () => {
  const from = bot.reqs.length;
  for (const args of [["pool"], ["quota", "yi"], ["send", "yi", "你好"], ["listen"], ["cache"]]) {
    const r = await go(home(), args, { HXAIOA_BOTARK_BASE: "", HXAIOA_BOTARK_KEY: "" });
    assert.notEqual(r.code, 0, args.join(" "));
    assert.match(r.stderr, /HXAIOA_BOTARK_KEY/);
    assert.match(r.stderr, /hxaioa direct login/);
  }
  assert.equal(bot.reqs.length, from);
  assert.equal(cf.reqs.length, 0);
});

test("pool: 首次取 /workspace 一次, 缓存新鲜时零请求, --refresh 或缓存过期才重取并写回; 缓存文件 600", async () => {
  const dir = home();
  const from = bot.reqs.length;
  const r1 = await go(dir, ["pool"]);
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(count(from, "GET", WS_PATH), 1);
  assert.ok(bot.reqs.slice(from).every((r) => r.auth === `Bearer ${KEY}`));
  assert.match(r1.stdout, /忙 \/ 在干活 1:\n {2}甲 \(jia · a1\) \| AIOA使用中\/队A \| 忙: 修 bug/);
  assert.match(r1.stdout, /离线 1:\n {2}庚/);
  clean(r1);
  const file = join(dir, "direct-cache.json");
  assert.equal(mode(file), PRIVATE);

  const mid = bot.reqs.length;
  const r2 = await go(dir, ["pool"]);
  assert.equal(r2.code, 0, r2.stderr);
  assert.equal(bot.reqs.length, mid, "缓存新鲜还打了 BotArk");
  assert.match(r2.stdout, /工作区缓存 \d+ 秒前/);

  await go(dir, ["pool", "--refresh"]);
  assert.equal(count(mid, "GET", WS_PATH), 1);

  const c = readJsonFile(file);
  c.workspace.at = Date.now() - 11 * 60_000;
  writeFileSync(file, JSON.stringify(c));
  const old = bot.reqs.length;
  await go(dir, ["pool"]);
  assert.equal(count(old, "GET", WS_PATH), 1);
  assert.ok(readJsonFile(file).workspace.at > Date.now() - 60_000, "过期重取后没写回");

  // 换了网关地址整份作废
  const other = await go(dir, ["cache", "--json"], { HXAIOA_BOTARK_BASE: `${bot.base}/` + "x" });
  assert.equal(JSON.parse(other.stdout).rows.length, 0);
});

test("本地锁定四种信号都标出且不进可派; send 点名锁定账号本地拒发, 网关没收到 POST", async () => {
  const dir = home();
  const r = await go(dir, ["pool", "--json"]);
  assert.equal(r.code, 0, r.stderr);
  const rows = JSON.parse(r.stdout).agents;
  const by = (s) => rows.filter((x) => x.state === s).map((x) => x.accountId).sort();
  assert.deepEqual(by("locked"), ["a3", "a4", "a5", "a6"]);
  assert.ok(!by("idle").some((a) => ["a3", "a4", "a5", "a6"].includes(a)));
  assert.deepEqual(by("busy"), ["a1"]);
  const text = (await go(dir, ["pool"])).stdout;
  for (const name of ["丙", "丁", "戊", "己"]) assert.match(text, new RegExp(`${name} \\([^)]*\\) \\| [^|]+ \\| ${LOCKED}`));
  assert.match(text, /下一个可派: 乙/);

  const from = bot.reqs.length;
  for (const who of ["丙", "ding", "a5", "己"]) {
    const s = await go(dir, ["send", who, "干活"]);
    assert.notEqual(s.code, 0, who);
    assert.match(s.stderr, /本地锁定/);
    clean(s);
  }
  assert.equal(count(from, "POST", /./), 0);
});

test("quota: 缓存 5 分钟内零请求, --refresh 重取; 网关 404 时丢工作区缓存重取一次", async () => {
  const dir = home();
  const from = bot.reqs.length;
  const r = await go(dir, ["quota", "yi"]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /乙 \(yi · a2\): 今日 25% \(3k\/10k\), 周期 40% \(40k\/100k\)/);
  assert.equal(count(from, "GET", "/api/v1/accounts/a2/quota"), 1);
  clean(r);
  const mid = bot.reqs.length;
  const again = await go(dir, ["quota", "乙"]);
  assert.match(again.stdout, /缓存 \d+ 秒前/);
  assert.equal(bot.reqs.length, mid);
  await go(dir, ["quota", "a2", "--refresh"]);
  assert.equal(count(mid, "GET", "/api/v1/accounts/a2/quota"), 1);

  // 缓存里有个网关已没有的账号: 404 后丢缓存重取工作区一次, 重取后认不出就报错
  const file = join(dir, "direct-cache.json");
  const c = readJsonFile(file);
  c.workspace.data.accounts.push({ id: "a404", handle: "gone", name: "gone", status: "online" });
  writeFileSync(file, JSON.stringify(c));
  const before404 = bot.reqs.length;
  const gone = await go(dir, ["quota", "gone"]);
  assert.notEqual(gone.code, 0);
  assert.equal(count(before404, "GET", WS_PATH), 1);
  assert.ok(!readJsonFile(file).workspace.data.accounts.some((a) => a.id === "a404"));
});

test("pool --quota --limit 2: 组里 5 个账号只查 2 个额度, 再跑复用缓存", async () => {
  const dir = home();
  const from = bot.reqs.length;
  const r = await go(dir, ["pool", "--group", "大组", "--quota", "--limit", "2"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(count(from, "GET", /\/quota$/), 2);
  assert.match(r.stdout, /共 5 个/);
  assert.equal((r.stdout.match(/今日 25%/g) ?? []).length, 2);
  const mid = bot.reqs.length;
  await go(dir, ["pool", "--group", "g_big", "--quota", "--limit", "2"]);
  assert.equal(bot.reqs.length, mid);
});

test("login: 密钥从标准输入读, 不收命令行参数; direct.json 与缓存 600, 输出不带密钥; logout 删干净", async () => {
  const dir = home();
  const noKey = { HXAIOA_BOTARK_BASE: "", HXAIOA_BOTARK_KEY: "" };
  const bad = await go(dir, ["login", bot.base, KEY], noKey);
  assert.notEqual(bad.code, 0);
  assert.ok(!existsSync(join(dir, "direct.json")));
  const r = await go(dir, ["login", bot.base], noKey, `${KEY}\n`);
  assert.equal(r.code, 0, r.stderr);
  clean(r);
  assert.equal(mode(join(dir, "direct.json")), PRIVATE);
  assert.equal(mode(join(dir, "direct-cache.json")), PRIVATE);
  assert.deepEqual(readJsonFile(join(dir, "direct.json")), { base: bot.base, key: KEY });
  // 之后只靠文件里的凭证, 缓存命中不发请求
  const from = bot.reqs.length;
  const p = await go(dir, ["pool"], noKey);
  assert.equal(p.code, 0, p.stderr);
  assert.equal(bot.reqs.length, from);
  const info = await go(dir, ["cache"], noKey);
  assert.match(info.stdout, /工作区 \(分组, Agent, 账号, 本地锁定\): \d+ 秒前, 新鲜/);
  clean(info);
  const out = await go(dir, ["logout"], noKey);
  assert.equal(out.code, 0, out.stderr);
  assert.ok(!existsSync(join(dir, "direct.json")) && !existsSync(join(dir, "direct-cache.json")));
});

test("direct: 明文 http 的远端网关地址拒用, 不发请求", async () => {
  const dir = home({});
  const r = await run(dir, "http://127.0.0.1:9", ["direct", "pool"], { HXAIOA_BOTARK_BASE: "http://gw.example", HXAIOA_BOTARK_KEY: "test-not-a-real-key" });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /https/);
  assert.doesNotMatch(r.stdout + r.stderr, /test-not-a-real-key/);
});
