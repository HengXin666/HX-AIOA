// check-docs 的检查器表: 每项 { id, level, describe, extract(md, file) -> refs, verify(ref, idx, file) -> true | 原因, summarize?(hits) }
import { posix } from "node:path";
import { UPSTREAM_MARK } from "../arch-patrol/docs.mjs";
import { mdLines } from "./md.mjs";
import { normPath } from "./repo-index.mjs";
import { BANNED_PHRASES, BANNED_PORTS } from "./tables.mjs";

// 计划与草案: 提到的文件与接口可能还没建, 只报警告
export const SOFT_DOCS = [/^docs\/design\//];
// 文档里省略前缀也常写的子项目源码根, 找不到时兜底查这些
const LOOSE_BASES = ["client/android", "client/web/src/ui", "client/web/src", "client/web", "server/src", "server", "protocol/src", "protocol", "cli"];
// 构建产物目录: 本地跑过才有
const BUILD_SEG = /(^|\/)(build|dist|out|outputs|node_modules)(\/|$)/;
// 省略后缀的模块引用 (core/link) 按这些后缀再试
const MOD_EXT = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".kt", ".md", "/index.ts", "/index.tsx"];
const EXT = /\.[A-Za-z]\w{0,7}$/;
// 示例占位文件名 (assets/x.webp, foo.ts)
const PLACEHOLDER = /(^|\/)(x|y|foo|bar|baz|example|xxx|my-\w+|your-\w+)(\.\w+)?$/;
// 同一行点名别的仓库 (HX-Home, HX-UI, hxoa 等) 时路径多半属于那个仓库
const OTHER_REPO = /HX-(?!AIOA)[A-Za-z]+|hxoa (仓库|的)|主库|私有源|t3code/i;
// 写的是过去的状态: 行里说了已删 / 改名 / 搬走, 已勾的清单项, 或表头是 "盘点时 / 当时 / 改前" 的列; 路径不在了是应该的
const HISTORY = /已删|删掉|已移除|已迁完|改名为|搬到|当时\)/;
const DONE_ITEM = /^\s*[-*] \[x\]/i;
const HISTORY_HEAD = /盘点时|当时|改前|原来/;
// 还没做的: 行里写了未做 / 没有这个接口, 或小节标题标了未实现 / 草案 (同 arch-patrol 的 docs.apiStale)
const PLANNED = /未做|未实现|没有这个接口/;
const DRAFT_SECTION = /未实现|草案|未做/;
const planned = (l) => PLANNED.test(l.text) || DRAFT_SECTION.test(l.section);
// 开头声明是草案 / 设计稿 / 调研的文档: 写的是打算建的文件与接口, 路径和接口不查
const PROPOSAL = /状态[:：]\s*(早期)?(草案|设计稿|调研|提案|规划)|^调研时间[:：]/m;
const isProposal = (md) => PROPOSAL.test(md.split("\n", 8).join("\n"));

const refsOf = (md, pick) => mdLines(md).flatMap((l) => (l.ignored || l.marker ? [] : pick(l).map((r) => ({ line: l.n, ...r }))));

// 行内代码里像仓库路径的词: 拆空格, 去掉行号与锚点, 跳过通配, 占位, URL 与绝对路径
function pathWords(span) {
  const out = [];
  for (let w of span.split(/\s+/)) {
    w = w.replace(/^[("'[]+|[)"',;:.\]]+$/g, "").replace(/^\.\//, "");
    w = w.replace(/(#L?\d+(-L?\d+)?|:\d+(-\d+)?(:\d+)?)$/, "").replace(/\/$/, "");
    if (!w.includes("/") || /[*<>{}$~|=?%\\]|:\/\/|\.\.\.|…/.test(w)) continue;
    // 带 :param 段的是路由 (ctx/topics/:n/close), 归 api 检查器
    if (/(^|\/):[A-Za-z]/.test(w)) continue;
    if (/^[/@-]/.test(w) || /[^\x21-\x7e]/.test(w) || /^\d/.test(w)) continue;
    out.push(w);
  }
  return out;
}

// 一个文档的查找根: 仓库根, 文档目录及其上级, 上级里子项目的 src, docs/client/<端> 对应的 client/<端>
function basesOf(file, idx) {
  const bases = [""];
  let d = posix.dirname(file);
  while (d && d !== ".") {
    bases.push(d);
    if (idx.files.has(`${d}/package.json`) && idx.dirs.has(`${d}/src`)) bases.push(`${d}/src`);
    d = posix.dirname(d);
  }
  // skill 里的相对引用常指同级 skill 目录
  if (/^(\.agents\/)?skills\//.test(file)) bases.push(...idx.skillDirs);
  const m = file.match(/^docs\/client\/([^/]+)\//);
  if (m) bases.push(`client/${m[1]}`, `client/${m[1]}/src`);
  return [...new Set([...bases, ...LOOSE_BASES, ...idx.javaRoots, ...idx.pluginDirs])];
}

const join = (b, p) => posix.normalize(b ? `${b}/${p}` : p);

const repoPaths = {
  id: "paths",
  level: "error",
  describe: "行内代码里的仓库路径要存在 (按仓库根, 文档目录, 最近子项目 src 解析)",
  extract: (md) =>
    isProposal(md)
      ? []
      : refsOf(md, (l) =>
          l.spans.flatMap((s, i) => {
            const head = l.heads[i];
            const other = OTHER_REPO.test(l.text) || OTHER_REPO.test(head);
            const history = HISTORY.test(l.text) || DONE_ITEM.test(l.text) || HISTORY_HEAD.test(head) || planned(l);
            return pathWords(s).map((p) => ({ ref: p, other, history }));
          }),
        ),
  verify(r, idx, file) {
    if (r.other || PLACEHOLDER.test(r.ref) || BUILD_SEG.test(r.ref) || idx.ignored.some((g) => r.ref === g || r.ref.startsWith(g + "/"))) return true;
    // 源码常量里的应用内路径 (作用域文件 context/SKILL.md 一类), 不是仓库文件
    if (idx.appPaths.has(r.ref)) return true;
    const bases = basesOf(file, idx);
    // 末段是 类名.成员 (browser/Browser.open): 按类所在文件查
    const member = r.ref.match(/^(.*\/[A-Z]\w*)\.([a-z]\w*)$/);
    const forms = member && !idx.exts.has(member[2]) ? [r.ref, member[1]] : [r.ref];
    if (bases.some((b) => forms.some((f) => MOD_EXT.some((e) => idx.has(join(b, f + e)))))) return true;
    // 第一段在哪个根下都没有: 多半是别的仓库或不是路径, 不报
    const segs = r.ref.split("/");
    const head = segs[0];
    if (head !== ".." && !bases.some((b) => idx.has(join(b, head)))) return true;
    // 两段且无后缀, 又不是以仓库顶层目录 (tools 除外, 它下面只有文件) 开头: 多半是方法名或帧名 (tools/list, term/open)
    if (segs.length === 2 && !EXT.test(r.ref) && (!idx.dirs.has(head) || head === "tools")) return true;
    // 文档常按小节上下文省略前缀 (小节开头写了 src/ui/agent/gui): 仓库里有以它结尾的路径就算对
    if (idx.suffix(r.ref)) return true;
    if (r.history) return true;
    const base = posix.basename(r.ref);
    const moved = (idx.byName.get(base) ?? []).slice(0, 2);
    return moved.length ? `不存在, 同名文件在 ${moved.join(", ")}` : "不存在";
  },
};

const METHOD = /\b(GET|POST|PUT|PATCH|DELETE|HEAD)\s+(\/[^\s`'"()，,;]*|[a-z][\w-]*\/[^\s`'"()，,;]*)/g;
const API = /(?<![\w.-])(\/api\/v\d+(?:\/(?:\{[^}\s]*\}|[^\s`'"()，,;<])*)?)/g;
// {a,b,c} 是几条路径的合写, 拆开各查一条
const alts = (p) => {
  const m = p.match(/\{([^{}]*,[^{}]*)\}/);
  return m ? m[1].split(",").flatMap((x) => alts(p.replace(m[0], x))) : [p];
};
const URL_HOST = /https?:\/\/([^/\s`]+)[^\s`]*$/;

function apiRefs(text, inSpan) {
  const out = [];
  const seen = new Set();
  for (const m of text.matchAll(METHOD)) {
    seen.add(m[2]);
    // 省略前导 / 与 /api/v1 的写法 (POST ctx/topics/:n/close)
    const path = m[2].startsWith("/") ? m[2] : `/${m[2]}`;
    out.push({ ref: `${m[1]} ${m[2]}`, path, bare: !m[2].startsWith("/") });
  }
  for (const m of text.matchAll(API)) {
    if (seen.has(m[1])) continue;
    const before = text.slice(0, m.index).match(URL_HOST);
    if (before && !/aioa|localhost|127\.0\.0\.1|example|<|\{/i.test(before[1])) continue;
    seen.add(m[1]);
    out.push({ ref: m[1], path: m[1] });
  }
  // 行内代码整段是 /xxx/yyy 且第一段是已知路由段: 省略了 /api/v1 的写法
  if (inSpan && !out.length && /^\/[a-z][\w-]*(\/[\x21-\x7e]*)?$/.test(text)) out.push({ ref: text, path: text, bare: true });
  // 不带前导 / 但有 :param 段的行内代码 (ctx/topics/:n/close) 也是路由
  if (inSpan && !out.length && /^[a-z][\w-]*(\/[\w.{}:-]+)+$/.test(text) && /\/:[A-Za-z]/.test(text)) out.push({ ref: text, path: `/${text}`, bare: true });
  // 省略号与中文占位的示意写法 (/api/v1/..., /drive/聊天文件) 不查
  return out.flatMap((r) => alts(r.path).map((path) => ({ ...r, path }))).filter((r) => !/\.\.\.|…|[^\x21-\x7e]/.test(r.path));
}

function routeMatch(p, routes) {
  const segs = p.split("/");
  const any = segs.at(-1) === "{*}";
  for (const r of routes) {
    const rs = r.split("/");
    const n = any ? segs.length - 1 : segs.length;
    if (rs.length < n) continue;
    let ok = true;
    for (let i = 0; i < n && ok; i++) ok = segs[i] === rs[i] || segs[i] === "{*}" || rs[i] === "{*}";
    if (ok) return true;
  }
  return false;
}

const apiPaths = {
  id: "api",
  level: "warn",
  describe: "写到的 HTTP 接口路径要在 server/src, protocol/src 或插件源码里出现 (参数段归一成通配)",
  extract: (md) =>
    isProposal(md)
      ? []
      : refsOf(md, (l) => {
          // 开头有 arch-patrol 上游标记的文档讲的是网关的接口, 本仓库找不到不算
          const skip = planned(l) || md.includes(UPSTREAM_MARK);
          const refs = l.fenced ? apiRefs(l.text, false) : l.spans.flatMap((s) => apiRefs(s, true));
          return refs.map((r) => ({ ...r, skip }));
        }),
  verify(r, idx) {
    const p = normPath(r.path);
    const head = p.replace(/^\/api\/v\d+/, "").split("/")[1];
    const ours = p.startsWith("/api/") || idx.routeHeads.has(head);
    const known = idx.routeHeads.has(head);
    // 没有 /api 前缀且第一段不是已知路由段: 多半是外部服务的接口 (GET /, POST /sync), 不报
    if (!ours) return true;
    const cands = p.startsWith("/api/") ? [p] : [p, `/api/v1${p === "/" ? "" : p}`];
    if (cands.some((c) => idx.routes.has(c) || routeMatch(c, idx.routes))) return true;
    // 已知路由段下按方法表挂的子路由 (/drive/chunk = /api/v1/drive + "PUT /chunk")
    const rest = p.replace(/^\/api\/v\d+/, "").split("/").slice(2).join("/");
    if (known && rest && routeMatch(`/${rest}`, idx.subRoutes)) return true;
    if (r.skip) return true;
    if (known) return "源码里找不到这个路径";
    return p.startsWith("/api/") ? `源码里找不到, 第一段 ${head} 也不是本仓库路由; 外部接口就加 check-docs: ignore` : "前缀不是本仓库路由, 外部接口就加 check-docs: ignore";
  },
};

const PORT = /(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]):(\d{2,5})\b/g;
const ports = {
  id: "ports",
  level: "error",
  describe: "本机端口 (127.0.0.1 / localhost) 汇总, 禁用端口报错",
  extract: (md) => refsOf(md, (l) => [...l.text.matchAll(PORT)].map((m) => ({ ref: m[0], port: Number(m[1]) }))),
  verify(r) {
    const b = BANNED_PORTS.find((x) => x.port === r.port);
    return b ? `禁用端口 (${b.date}): ${b.reason}` : true;
  },
  summarize(hits) {
    const by = new Map();
    for (const h of hits) {
      const s = by.get(h.port) ?? new Set();
      s.add(h.file);
      by.set(h.port, s);
    }
    return [...by].sort((a, b) => a[0] - b[0]).map(([port, fs]) => ({ port, banned: BANNED_PORTS.some((x) => x.port === port), files: [...fs].sort() }));
  },
};

const banned = {
  id: "banned",
  level: "error",
  describe: "主人否过的说法 (tables.mjs 的 BANNED_PHRASES), 登记禁令本身的句子不算",
  extract: (md) =>
    refsOf(md, (l) =>
      BANNED_PHRASES.filter((b) => b.pattern.test(l.text) && (!b.near || b.near.test(l.text)) && !(b.unless && b.unless.test(l.text))).map((b) => ({
        ref: b.id,
        entry: b,
      })),
    ),
  verify: (r) => `${r.entry.date}: ${r.entry.reason}`,
};

export const CHECKERS = [repoPaths, apiPaths, ports, banned];
