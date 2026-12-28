// 文档站数据: 挑 docs/ 下给用户看的 Markdown (入门, 部署, 功能, 客户端, 接口) 渲染成 HTML, 站内链接改写成官网路由, 其余指向 GitHub
// 设计, 流程, 调研类文档不进官网 (链接到它们的改指 GitHub)
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { render } from "./md.mjs";

const REPO = "https://github.com/HengXin666/HX-AIOA";
const RAW = "https://raw.githubusercontent.com/HengXin666/HX-AIOA/main";
const CHARS_PER_MIN = 400;

// 分组: id, 标题, 一句话, 图标, 收哪些文件 (相对仓库根)
export const DOC_GROUPS = [
  { id: "start", title: "入门", line: "接入 Agent, 装命令行, 推第一条消息", icon: "rocket", files: ["docs/agent-guide.md", "docs/client/cli.md", "docs/agent-push.md", "docs/features/agent-gui.md"] },
  { id: "deploy", title: "部署与运维", line: "Cloudflare 或 Docker 自托管, 密钥与额度", icon: "cloud", dir: "docs/deploy", first: ["docs/deploy/docker.md", "docs/deploy/cloudflare.md", "docs/deploy/env.md"] },
  { id: "features", title: "功能", line: "每个功能怎么用, 背后怎么做", icon: "sparkles", dir: "docs/features", skip: ["docs/features/agent-gui.md"] },
  { id: "client", title: "客户端", line: "安卓与 Web 的结构, 通知, 耗电与测试", icon: "smartphone", dir: "docs/client", skip: ["docs/client/cli.md"] },
  { id: "api", title: "接口", line: "协议, 帧, 外接令牌与插件契约", icon: "code-xml", dir: "docs/api" },
  { id: "plugins", title: "插件开发", line: "插件市场格式与上架", icon: "puzzle", files: ["plugins/README.md"] },
];

const walk = (root, dir) => {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).sort().flatMap((f) => {
    const rel = posix.join(dir, f);
    if (statSync(join(root, rel)).isDirectory()) return walk(root, rel);
    return f.endsWith(".md") ? [rel] : [];
  });
};

export const slugOf = (rel) => (rel === "plugins/README.md" ? "plugins" : rel.replace(/^docs\//, "").replace(/\.md$/, ""));

// docs/README.md 索引表里每篇的一句话说明
function blurbs(root) {
  const out = new Map();
  const f = join(root, "docs/README.md");
  if (!existsSync(f)) return out;
  for (const m of readFileSync(f, "utf8").matchAll(/^\|\s*\[[^\]]+\]\(([^)]+)\)\s*\|\s*(.+?)\s*\|\s*$/gm)) out.set(posix.normalize(posix.join("docs", m[1])), m[2].replace(/`/g, ""));
  return out;
}

export function genDocs(root, git) {
  const blurb = blurbs(root);
  const seen = new Set();
  const groups = DOC_GROUPS.map((g) => {
    let files = g.files ?? walk(root, g.dir).filter((f) => !(g.skip ?? []).includes(f));
    if (g.first) files = [...g.first.filter((f) => files.includes(f)), ...files.filter((f) => !g.first.includes(f))];
    files = files.filter((f) => existsSync(join(root, f)) && !seen.has(f));
    files.forEach((f) => seen.add(f));
    return { ...g, files };
  });
  const bySrc = new Map();
  for (const g of groups) for (const f of g.files) bySrc.set(f, { slug: slugOf(f), group: g.id });

  const docs = [];
  for (const g of groups) {
    for (const src of g.files) {
      const md = readFileSync(join(root, src), "utf8");
      const dir = posix.dirname(src);
      const link = (href) => {
        if (/^(https?:|mailto:)/.test(href)) return href;
        if (href.startsWith("#")) return href;
        const [p, hash = ""] = href.split("#");
        const target = posix.normalize(posix.join(dir, p));
        const hit = bySrc.get(target);
        if (hit) return `@docs/${hit.slug}/${hash ? `#${hash}` : ""}`;
        if (existsSync(join(root, target))) return `${REPO}/${statSync(join(root, target)).isDirectory() ? "tree" : "blob"}/main/${target}${hash ? `#${hash}` : ""}`;
        return null;
      };
      const img = (u) => (/^https?:/.test(u) ? u : `${RAW}/${posix.normalize(posix.join(dir, u))}`);
      const r = render(md, { link, img });
      const h1 = r.headings.find((h) => h.depth === 1);
      const title = (h1?.text ?? src).replace(/\s*\(#\d+[^)]*\)\s*$/, "");
      const firstP = /<p>([\s\S]*?)<\/p>/.exec(r.html)?.[1]?.replace(/<[^>]+>/g, "") ?? "";
      const chars = r.text.replace(/\s+/g, "").length;
      docs.push({
        slug: slugOf(src),
        src,
        group: g.id,
        title,
        desc: blurb.get(src) ?? firstP.slice(0, 90),
        html: h1 ? r.html.replace(/<h1[^>]*>[\s\S]*?<\/h1>\n?/, "") : r.html,
        headings: r.headings.filter((h) => h.depth === 2 || h.depth === 3),
        text: r.text.replace(/\s+/g, " ").trim(),
        mins: Math.max(1, Math.round(chars / CHARS_PER_MIN)),
        updated: git(["log", "-1", "--format=%cs", "--", src]) || null,
      });
    }
  }
  return { groups: groups.map(({ files, dir, skip, first, ...g }) => ({ ...g, docs: files.map(slugOf) })), docs };
}

