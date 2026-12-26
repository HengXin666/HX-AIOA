#!/usr/bin/env node
// 部署前等发版资产齐 (#1771): hxaioa update 的应有版本读服务端 ctx/me (协议 CLI_VERSION / CORE_SKILL_VERSION), 跟部署上线;
// release 由 cli.yml 另一条工作流建。部署先完就报一个下不到的版本 (14:25 线上: cli-v0.9.58 的 SHA256SUMS 404)。部署在 wrangler deploy 前跑这里。
//   node tools/release-ready.mjs --self-test
//   node tools/release-ready.mjs [--wait 秒]     核对 (要 GH_TOKEN 或 GITHUB_TOKEN); --wait 时没齐就每 20 秒再查, 到点还没齐退出 1
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const API = process.env.GITHUB_API_URL || "https://api.github.com";
const REPO = process.env.GITHUB_REPOSITORY || "HengXin666/HX-AIOA";
const SUMS = "SHA256SUMS";
const POLL_MS = 20_000;

/** 协议里钉死的版本号 -> 要齐的 release 与各自必须有的资产。 */
export function wanted(src) {
  const pick = (name) => new RegExp(`export const ${name} = "([^"]+)"`).exec(src)?.[1];
  const [skill, skillV, cliV] = [pick("CORE_SKILL"), pick("CORE_SKILL_VERSION"), pick("CLI_VERSION")];
  if (!skill || !skillV || !cliV) throw new Error("protocol/src/v1/agent-skill.ts 里读不到 CORE_SKILL / CORE_SKILL_VERSION / CLI_VERSION");
  return [
    { tag: `cli-v${cliV}`, assets: ["hxaioa.mjs", SUMS] },
    { tag: `skill-${skill}-v${skillV}`, assets: [`${skill}.skill.json`, SUMS] },
  ];
}

/** 一个 release 缺哪些资产; release 不存在 (null) 或还是草稿就全缺。只认上传完的 (state uploaded)。 */
export function missing(release, want) {
  if (!release || release.draft) return want.assets;
  const have = new Set((release.assets ?? []).filter((a) => a.state === "uploaded").map((a) => a.name));
  return want.assets.filter((n) => !have.has(n));
}

async function fetchRelease(tag, token) {
  const res = await fetch(`${API}/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`, { headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`读 release ${tag} 回 ${res.status}`);
  return res.json();
}

async function check(wants, token) {
  const out = [];
  for (const w of wants) {
    const lack = missing(await fetchRelease(w.tag, token), w);
    if (lack.length) out.push(`${w.tag} 缺 ${lack.join(", ")}`);
  }
  return out;
}

async function main(argv) {
  const i = argv.indexOf("--wait");
  const waitS = i >= 0 ? Number(argv[i + 1]) : 0;
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
  const wants = wanted(readFileSync(new URL("../protocol/src/v1/agent-skill.ts", import.meta.url), "utf8"));
  const until = Date.now() + waitS * 1000;
  for (;;) {
    const lack = await check(wants, token);
    if (!lack.length) return console.log(`发版资产齐: ${wants.map((w) => w.tag).join(", ")}`);
    if (Date.now() >= until) {
      console.error(`发版资产没齐, 不部署 (服务端会报一个下不到的版本): ${lack.join("; ")}`);
      process.exit(1);
    }
    console.log(`等发版: ${lack.join("; ")}`);
    await new Promise((ok) => setTimeout(ok, POLL_MS));
  }
}

function selfTest() {
  const src = 'export const CORE_SKILL = "hx-aioa";\nexport const CORE_SKILL_VERSION = "13.47";\nexport const CLI_VERSION = "0.9.58";\n';
  const [cli, skill] = wanted(src);
  const eq = (a, b, why) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`自测失败: ${why}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  };
  eq([cli.tag, skill.tag], ["cli-v0.9.58", "skill-hx-aioa-v13.47"], "版本号换成 tag");
  eq(skill.assets, ["hx-aioa.skill.json", SUMS], "skill 包与校验");
  eq(missing(null, cli), ["hxaioa.mjs", SUMS], "release 还没建");
  eq(missing({ draft: true, assets: [{ name: "hxaioa.mjs", state: "uploaded" }, { name: SUMS, state: "uploaded" }] }, cli), ["hxaioa.mjs", SUMS], "草稿不算");
  eq(missing({ assets: [{ name: "hxaioa.mjs", state: "uploaded" }] }, cli), [SUMS], "14:25 线上: 缺 SHA256SUMS");
  eq(missing({ assets: [{ name: "hxaioa.mjs", state: "uploaded" }, { name: SUMS, state: "starter" }] }, cli), [SUMS], "没传完的不算");
  eq(missing({ assets: [{ name: "hxaioa.mjs", state: "uploaded" }, { name: SUMS, state: "uploaded" }] }, cli), [], "齐了");
  let threw = false;
  try {
    wanted("export const CLI_VERSION = \"1.0.0\";");
  } catch {
    threw = true;
  }
  eq(threw, true, "读不到版本号要报错");
  console.log("release-ready 自测 8 条通过");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--self-test")) selfTest();
  else await main(process.argv.slice(2));
}
