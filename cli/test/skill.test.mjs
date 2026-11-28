import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeServer, home, readJsonFile, run } from "./helpers.mjs";

// skill 从 GitHub release 装并校验 sha256, 更新只走显式的 hxaioa update (#166)
const GIT = "https://raw.githubusercontent.com";
const REL = "/HengXin666/HX-AIOA/releases/download";
const ME = { me: { name: "イデア", channel: "g1", sourceId: "agent:1" } };
const COMMIT = "a".repeat(40);
const THIRD = `${GIT}/acme/skills/main/acme.x/skill`;

const sha = (t) => createHash("sha256").update(t).digest("hex");

function brief(version, todoVersion = "1.0", { auto = false, third } = {}) {
  const skills = [
    { id: "hx-aioa", version, url: `${GIT}/HengXin666/HX-AIOA/main/skills/hx-aioa/` },
    { id: "hengxin666.todo", version: todoVersion, url: `${GIT}/HengXin666/HX-AIOA/main/plugins/hengxin666.todo/skill/` },
    ...(third ? [{ id: "acme.x", version: third, url: THIRD }] : []),
  ];
  return { version: "b1", name: "イデア", channel: "g1", title: "点子待办", reads: ["g1"], skills, want: { setup: 1, skills: Object.fromEntries(skills.map((s) => [s.id, s.version])), ...(auto ? { auto: true } : {}) }, missing: [] };
}

const wantOf = (b) => [`setup=${b.want.setup}`, ...Object.entries(b.want.skills).map(([id, v]) => `${id}@${v}`), ...(b.want.auto ? ["auto"] : [])].join(",");

function api(b, { pending = [] } = {}) {
  return fakeServer(({ path, method }) => {
    const headers = { "X-Aioa-Want": wantOf(b) };
    if (path === "/api/v1/chat-agent/me") return { json: ME, headers };
    if (path === "/api/v1/chat-agent/next") return { json: { pending, head: 10, cursor: 10, briefVersion: b.version, brief: b }, headers };
    if (path === "/api/v1/messages" && method === "POST") return { json: { ok: true, seq: 11 }, headers };
  });
}

/** 假 GitHub: release 包与 SHA256SUMS (tamper 时故意给错哈希), 第三方的提交解析与 raw。 */
function github(releases, { tamper = false, third } = {}) {
  const files = {};
  for (const [id, v, extra] of releases) {
    const tag = `skill-${id}-v${v}`;
    const body = JSON.stringify({ name: id, version: v, ...(extra ?? {}), files: id === "hx-aioa" ? { "SKILL.md": `核心 ${v}`, "steps/1-next/index.md": "next" } : { "handle.md": `${id} 契约 ${v}` } });
    files[`${REL}/${tag}/${id}.skill.json`] = body;
    files[`${REL}/${tag}/SHA256SUMS`] = `${tamper ? sha("x") : sha(body)}  ${id}.skill.json\n`;
  }
  if (third) {
    files["/repos/acme/skills/commits/main"] = COMMIT;
    files[`/acme/skills/${COMMIT}/acme.x/skill/manifest.json`] = JSON.stringify({ name: "acme.x", version: third, files: ["handle.md"] });
    files[`/acme/skills/${COMMIT}/acme.x/skill/handle.md`] = "第三方契约";
  }
  return fakeServer(({ path }) => (path in files ? { text: files[path] } : undefined));
}

const envOf = (gh) => ({ HXAIOA_GITHUB_BASE: gh.base, HXAIOA_GITHUB_API: gh.base, HXAIOA_GIT_BASE: gh.base });

function installed(dir, v) {
  mkdirSync(join(dir, "hx-aioa"), { recursive: true });
  writeFileSync(join(dir, "hx-aioa", "SKILL.md"), `核心 ${v}`);
}

test("next 只打印一行可用更新与策略, 不下载不安装; 别的命令不再碰版本", async () => {
  const gh = await github([["hx-aioa", "1.1"], ["hengxin666.todo", "1.0"]]);
  const sk = mkdtempSync(join(tmpdir(), "skills-"));
  installed(sk, "1.0");
  const cfg = { skill: { setup: 1, skills: { "hx-aioa": "1.0", "hengxin666.todo": "1.0", "acme.x": "1.1" }, dir: sk } };
  const cases = [
    [brief("1.1"), /^可用更新: hx-aioa 1\.1 \(主人已授权自动更新\)$/m],
    [brief("2.0"), /^可用更新: hx-aioa 2\.0 \(大版本, 需主人在群里同意\)$/m],
    [brief("2.0", "1.0", { auto: true }), /^可用更新: hx-aioa 2\.0 \(大版本, 主人已授权自动更新\)$/m],
    [brief("1.0", "1.0", { third: "1.2" }), /^可用更新: acme\.x 1\.2 \(来自 acme\/skills 分支 main\) \(主人已授权自动更新\)$/m],
  ];
  try {
    for (const [b, expect] of cases) {
      const srv = await api(b);
      const dir = home(cfg);
      try {
        const r = await run(dir, srv.base, ["next"], envOf(gh));
        assert.equal(r.code, 2, r.stderr);
        assert.match(r.stdout, expect);
        assert.match(r.stdout.trim().split("\n").at(-1), /^下一步: /, "更新那行在 下一步 之前");
        assert.equal(srv.reqs[0].headers["x-aioa-skill"], "setup=1,hx-aioa@1.0,hengxin666.todo@1.0,acme.x@1.1");
        const me = await run(dir, srv.base, ["me"], envOf(gh));
        assert.doesNotMatch(me.stdout, /可用更新|已自动更新/);
        assert.equal(readJsonFile(join(dir, "config.json")).skill.skills["hx-aioa"], "1.0");
      } finally {
        await srv.close();
      }
    }
    assert.equal(gh.reqs.length, 0, "next 不碰 GitHub");
    assert.equal(readFileSync(join(sk, "hx-aioa", "SKILL.md"), "utf8"), "核心 1.0");
  } finally {
    await gh.close();
  }
});

test("update --check 只列出来源与策略; update 校验后安装并在群里说一句", async () => {
  const gh = await github([["hx-aioa", "1.1", { cli: "0.0.1" }], ["hengxin666.todo", "1.0"]], { third: "1.2" });
  const srv = await api(brief("1.1", "1.0", { third: "1.2" }));
  const sk = mkdtempSync(join(tmpdir(), "skills-"));
  installed(sk, "1.0");
  const dir = home({ skill: { setup: 1, skills: { "hx-aioa": "1.0", "hengxin666.todo": "1.0", "acme.x": "1.1" }, dir: sk } });
  try {
    const c = await run(dir, srv.base, ["update", "--check"], envOf(gh));
    assert.equal(c.code, 0, c.stderr);
    assert.match(c.stdout, /^hx-aioa 1\.0 -> 1\.1: GitHub release skill-hx-aioa-v1\.1, 装时校验 sha256$/m);
    assert.match(c.stdout, /^acme\.x 1\.1 -> 1\.2: 第三方 acme\/skills@aaaaaaa, 按提交下载, 没有官方校验和$/m);
    assert.match(c.stdout, /^策略: 主人已授权自动更新$/m);
    assert.equal(readFileSync(join(sk, "hx-aioa", "SKILL.md"), "utf8"), "核心 1.0");
    assert.equal(srv.reqs.find((q) => q.path.endsWith("/next")).query.update, "1");

    const u = await run(dir, srv.base, ["update"], envOf(gh));
    assert.equal(u.code, 0, u.stderr);
    assert.equal(readFileSync(join(sk, "hx-aioa", "SKILL.md"), "utf8"), "核心 1.1");
    assert.equal(readFileSync(join(sk, "hx-aioa", "steps", "2-handle", "impl", "hengxin666.todo.md"), "utf8"), "hengxin666.todo 契约 1.0");
    assert.equal(readFileSync(join(sk, "hx-aioa", "steps", "2-handle", "impl", "acme.x.md"), "utf8"), "第三方契约");
    assert.deepEqual(readJsonFile(join(sk, "hx-aioa", "manifest.json")).files, ["SKILL.md", "steps/1-next/index.md"]);
    assert.match(u.stdout, /hx-aioa: GitHub release skill-hx-aioa-v1\.1, sha256 [0-9a-f]{12} 已校验/);
    assert.match(u.stdout, /acme\.x: 第三方 acme\/skills@aaaaaaa/);
    const said = srv.reqs.filter((q) => q.path === "/api/v1/messages");
    assert.deepEqual(said.map((q) => q.body.text), ["已更新到 hx-aioa 1.1, acme.x 1.2"]);
    assert.equal(readJsonFile(join(dir, "config.json")).skill.skills["acme.x"], "1.2");
    assert.equal(readJsonFile(join(dir, "config.json")).skill.cli, "0.0.1");
    assert.deepEqual(readdirSync(sk), ["hx-aioa"]);
  } finally {
    await srv.close();
    await gh.close();
  }
});

test("大版本: 开关关着时 update 什么都不装 (退出码 3), 主人同意后 --major 才装", async () => {
  const gh = await github([["hx-aioa", "2.0"], ["hengxin666.todo", "1.0"]]);
  const srv = await api(brief("2.0"));
  const sk = mkdtempSync(join(tmpdir(), "skills-"));
  installed(sk, "1.0");
  const dir = home({ skill: { setup: 1, skills: { "hx-aioa": "1.0", "hengxin666.todo": "1.0" }, dir: sk } });
  try {
    const no = await run(dir, srv.base, ["upgrade"], envOf(gh));
    assert.equal(no.code, 3, no.stdout + no.stderr);
    assert.match(no.stdout, /需主人在群里同意[\s\S]*"同意更新"[\s\S]*hxaioa update --major/);
    assert.equal(gh.reqs.length, 0);
    assert.equal(srv.reqs.filter((q) => q.path === "/api/v1/messages").length, 0);
    const yes = await run(dir, srv.base, ["update", "--major"], envOf(gh));
    assert.equal(yes.code, 0, yes.stderr);
    assert.equal(readFileSync(join(sk, "hx-aioa", "SKILL.md"), "utf8"), "核心 2.0");
    assert.equal(srv.reqs.filter((q) => q.path === "/api/v1/messages")[0].body.text, "已更新到 hx-aioa 2.0");
  } finally {
    await srv.close();
    await gh.close();
  }
});

test("sha256 对不上: 不安装, 旧目录不动, 群里不说已更新", async () => {
  const gh = await github([["hx-aioa", "1.1"], ["hengxin666.todo", "1.0"]], { tamper: true });
  const srv = await api(brief("1.1"));
  const sk = mkdtempSync(join(tmpdir(), "skills-"));
  installed(sk, "1.0");
  const dir = home({ skill: { setup: 1, skills: { "hx-aioa": "1.0", "hengxin666.todo": "1.0" }, dir: sk } });
  try {
    const r = await run(dir, srv.base, ["update"], envOf(gh));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /sha256 对不上/);
    assert.equal(readFileSync(join(sk, "hx-aioa", "SKILL.md"), "utf8"), "核心 1.0");
    assert.deepEqual(readdirSync(sk), ["hx-aioa"]);
    assert.equal(srv.reqs.filter((q) => q.path === "/api/v1/messages").length, 0);
  } finally {
    await srv.close();
    await gh.close();
  }
});

test("skill install: 缺包时失败不破坏旧目录, 成功时原子替换并记下 setup", async () => {
  const gh = await github([["hx-aioa", "1.1"]]);
  const srv = await api(brief("1.1"));
  const sk = mkdtempSync(join(tmpdir(), "skills-"));
  installed(sk, "1.0");
  const dir = home({});
  try {
    const bad = await run(dir, srv.base, ["skill", "install", "--setup", "3", "--dir", sk], envOf(gh));
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /下载失败/);
    assert.equal(readFileSync(join(sk, "hx-aioa", "SKILL.md"), "utf8"), "核心 1.0");
    assert.deepEqual(readdirSync(sk), ["hx-aioa"]);
    assert.equal(readJsonFile(join(dir, "config.json")).skill, undefined);
    await gh.close();
    const gh2 = await github([["hx-aioa", "1.1"], ["hengxin666.todo", "1.0"]]);
    const ok = await run(dir, srv.base, ["skill", "install", "--setup", "3", "--dir", sk], envOf(gh2));
    await gh2.close();
    assert.equal(ok.code, 0, ok.stderr);
    assert.match(ok.stdout, /hx-aioa@1\.1, hengxin666\.todo@1\.0 \(接入版本 3\)/);
    assert.ok(existsSync(join(sk, "hx-aioa", "manifest.json")));
    const rec = readJsonFile(join(dir, "config.json")).skill;
    assert.equal(rec.setup, 3);
    assert.equal(rec.dir, sk);
    assert.equal(srv.reqs.find((q) => q.path.endsWith("/next")).query.brief, "");
  } finally {
    await srv.close();
  }
});

test("包里的路径不安全就拒绝, 不写目录外的文件", async () => {
  const body = JSON.stringify({ name: "hx-aioa", version: "1.1", files: { "../evil.md": "x" } });
  const files = { [`${REL}/skill-hx-aioa-v1.1/hx-aioa.skill.json`]: body, [`${REL}/skill-hx-aioa-v1.1/SHA256SUMS`]: `${sha(body)}  hx-aioa.skill.json\n` };
  const gh = await fakeServer(({ path }) => (path in files ? { text: files[path] } : undefined));
  const srv = await api(brief("1.1"));
  const sk = mkdtempSync(join(tmpdir(), "skills-"));
  try {
    const r = await run(home({}), srv.base, ["skill", "install", "--dir", sk], envOf(gh));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /不安全的路径/);
    assert.deepEqual(readdirSync(sk), []);
  } finally {
    await srv.close();
    await gh.close();
  }
});
