// CLI 发版用 (#166): 核心 skill 与带 skill 的官方插件各打成一个 <id>.skill.json, 和 SHA256SUMS 一起放进 <输出目录>/skill-<id>-v<版本>/
// 用法: node tools/skill-bundle.mjs [输出目录]; 每行打印一个 release 标签。包的格式见 docs/design/agent-skill.md
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.argv[2] ?? join("out", "skills");
const MANIFEST = "manifest.json";
const PLUGINS = "plugins";
const SUMS = "SHA256SUMS";

const plugins = readdirSync(PLUGINS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(PLUGINS, d.name, "skill"))
  .filter((d) => existsSync(join(d, MANIFEST)));

for (const dir of [join("skills", "hx-aioa"), ...plugins]) {
  const m = JSON.parse(readFileSync(join(dir, MANIFEST), "utf8"));
  const files = Object.fromEntries(m.files.map((f) => [f, readFileSync(join(dir, f), "utf8")]));
  const tag = `skill-${m.name}-v${m.version}`;
  const name = `${m.name}.skill.json`;
  const text = `${JSON.stringify({ ...m, files })}\n`;
  const sha = createHash("sha256").update(text).digest("hex");
  mkdirSync(join(OUT, tag), { recursive: true });
  writeFileSync(join(OUT, tag, name), text);
  writeFileSync(join(OUT, tag, SUMS), `${sha}  ${name}\n`);
  console.log(tag);
}
