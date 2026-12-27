// 聊天里的外部链接胶囊 (#1852, 群议题 #25978): 全在本机算, 不发请求, 不耗服务端额度, 不加轮询; 消息里存的仍是原 URL 文本, 复制 / 转发 / 引用拿到原文。
// 本机一定拿得到的: 协议, 域名, 路径段, 查询, 锚点, 作者写的链接文字; 按下面的站点规则拆成短名, 例如 github.com/HengXin666/HX-AIOA/pull/1836 -> HX-AIOA #1836。
// 本机有时拿得到的 (命中才加, 没命中不补): 群名, 议题标题, 打开过的 GitHub 页里的 PR / issue 标题; 两端各自读本机已有的数据, 见 docs/features/ext-link.md。
// 安卓 kit ExtLink.kt 同一套规则, 单测读同一批例子 (ext-link.cases.json)。

// 具名切点: 消息正文里一条外部链接的画法 (入参 原文片段, URL, 链接文字, 版式; 结果 渲染节点; core: extLinkOf 拆字段 + 本机标题 + 按版式画胶囊)
export const POINT_MESSAGE_LINK = "ui.chat.message.link";
// 具名切点: 悬浮 (Web) / 长按 (安卓) 链接详情卡 (入参 ExtLink 与本机标题; core: 站点, 类型, 仓库, 路径, 标题来自哪, 打开与复制)
export const POINT_MESSAGE_LINK_CARD = "ui.chat.message.link.card";
// 具名切点: 站点规则表 (入参 URL 与本站域名, 结果 ExtLink 或 null; core: EXT_LINK_RULES 逐条试), 插件可加站点或盖住内置规则
export const POINT_EXT_LINK_RULES = "chat.link.rules";

// 版式 (#1852 Heng_Xin 2026-12-27: 四种都做成设置可选可预览, 推荐胶囊当默认): 两端外观同名同值
// pill = 图标 + 短名 + 本机标题 (有才画) 或灰字补充; compact = 图标 + 短名, 标题只在悬浮 / 长按; link = 图标 + 短名带下划线; raw = 原样网址 (改前的样子)
export const EXT_LINK_LOOKS = ["pill", "compact", "link", "raw"] as const;
export type ExtLinkLook = (typeof EXT_LINK_LOOKS)[number];
export const EXT_LINK_LOOK_DEFAULT: ExtLinkLook = "pill";
export const EXT_LINK_LOOK_TEXT: Record<ExtLinkLook, string> = { pill: "胶囊 (推荐)", compact: "紧凑", link: "文字链", raw: "原样网址" };
// 三个开关 (两端同名同值, 默认都开): 胶囊里带本机已有的标题; 悬浮 / 长按显示链接详情; 本站链接 (群 / 议题) 画成站内胶囊
export const EXT_LINK_SWITCH_TEXT = { extLinkTitle: "胶囊里带本机已有的标题", extLinkCard: "悬浮显示链接详情", extLinkSite: "本站链接 (群 / 议题) 画成站内胶囊" } as const;
// 短名最多几个字, 标题最多几个字, 超出省略
export const EXT_LINK_SHORT_MAX = 32;
export const EXT_LINK_TITLE_MAX = 18;

// 图标种类 (两端各自的内置字形, 不取 favicon)
export type ExtLinkKind = "gh-pr" | "gh-issue" | "gh-file" | "gh-commit" | "gh-run" | "gh-release" | "gh-repo" | "gh-user" | "doc" | "site-chat" | "site-topic" | "web";
export const EXT_LINK_KIND_TEXT: Record<ExtLinkKind, string> = {
  "gh-pr": "Pull Request",
  "gh-issue": "Issue",
  "gh-file": "文件",
  "gh-commit": "提交",
  "gh-run": "Actions 运行",
  "gh-release": "发版",
  "gh-repo": "仓库",
  "gh-user": "用户",
  doc: "文档",
  "site-chat": "本站群",
  "site-topic": "本站议题",
  web: "网页",
};

/** 一条外部链接拆出来的字段: short 是胶囊里的短名, sub 是 URL 里就有的补充 (仓库 · 分支, 文档站域名), key 是查本机标题用的键, repo 是 owner/name。 */
export type ExtLink = { url: string; kind: ExtLinkKind; short: string; sub?: string; host: string; path: string; key?: string; repo?: string; room?: string; topic?: number };

export type ExtLinkRule = { id: string; match: (u: URL, self: readonly string[]) => ExtLink | null };

const clip = (s: string, max: number): string => {
  const cps = [...s];
  return cps.length > max ? `${cps.slice(0, max - 1).join("")}…` : s;
};
const dec = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const SHA = /^[0-9a-f]{7,40}$/i;
const base = (u: URL, kind: ExtLinkKind, short: string, more: Partial<ExtLink> = {}): ExtLink => ({ url: u.href, kind, short: clip(short, EXT_LINK_SHORT_MAX), host: u.hostname.replace(/^www\./, ""), path: dec(u.pathname), ...more });

// github.com: PR, issue, 文件 (行号), 提交, 运行, 发版, 仓库, 用户; 其余页按 "仓库 页名"
const GH_PAGES: Record<string, string> = { pulls: "PR", issues: "Issue", actions: "Actions", releases: "发版", wiki: "Wiki", commits: "提交", branches: "分支", tags: "标签", discussions: "讨论", projects: "项目", settings: "设置", compare: "对比" };
const github: ExtLinkRule = {
  id: "github",
  match(u) {
    if (u.hostname !== "github.com" && u.hostname !== "www.github.com") return null;
    const seg = u.pathname.split("/").filter(Boolean).map(dec);
    if (!seg.length) return null;
    const [owner, name, page, a, ...rest] = seg as [string, string?, string?, string?, ...string[]];
    if (!name) return base(u, "gh-user", `@${owner}`);
    const repo = `${owner}/${name}`;
    const num = a && /^\d+$/.test(a) ? a : undefined;
    if ((page === "pull" || page === "pulls") && num) return base(u, "gh-pr", `${name} #${num}`, { key: `gh:${repo}#${num}`, repo });
    if (page === "issues" && num) return base(u, "gh-issue", `${name} #${num}`, { key: `gh:${repo}#${num}`, repo });
    if ((page === "blob" || page === "tree") && a) {
      const file = rest.at(-1) ?? name;
      const line = /^#L(\d+)/.exec(u.hash)?.[1];
      const ref = SHA.test(a) ? a.slice(0, 7) : a;
      return base(u, "gh-file", `${file}${page === "tree" && rest.length ? "/" : ""}${line ? `:${line}` : ""}`, { sub: `${name} · ${ref}`, repo });
    }
    if (page === "commit" && a) return base(u, "gh-commit", `${name}@${a.slice(0, 7)}`, { key: `gh:${repo}@${a.slice(0, 7)}`, repo });
    if (page === "actions" && a === "runs" && rest[0]) return base(u, "gh-run", `${name} 运行`, { sub: `#${rest[0]}`, key: `gh:${repo}/runs/${rest[0]}`, repo });
    if (page === "releases" && a === "tag" && rest[0]) return base(u, "gh-release", `${name} ${rest[0]}`, { repo });
    if (!page) return base(u, "gh-repo", repo, { repo });
    return base(u, "gh-repo", `${name} ${GH_PAGES[page] ?? page}`, { repo });
  },
};

// 本站链接: 部署自己的域名下 #/chat/<群> 与 #/chat/<群>/topic/<号>, 群名与议题标题从本机列表取
const site: ExtLinkRule = {
  id: "site",
  match(u, self) {
    if (!self.includes(u.host)) return null;
    const m = /^#\/chat\/([^/?]+)(?:\/topic\/([1-9]\d{0,8}))?/.exec(u.hash);
    if (!m) return null;
    const room = dec(m[1]!);
    if (m[2]) return base(u, "site-topic", `议题#${m[2]}`, { room, topic: Number(m[2]) });
    return base(u, "site-chat", `群 ${room}`, { room, key: `chat:${room}` });
  },
};

// 文档站: docs.x / developers.x / developer.x 子域, 或路径里有 /docs/; 短名取最后一段 slug 转成词 + "文档", 补充是域名
const DOC_HOST = /^(docs|developers?|devdocs|learn|wiki)\./;
const titleWords = (slug: string): string =>
  dec(slug)
    .replace(/\.(html?|md)$/, "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
const doc: ExtLinkRule = {
  id: "doc",
  match(u) {
    const host = u.hostname.replace(/^www\./, "");
    if (!DOC_HOST.test(host) && !u.pathname.includes("/docs/")) return null;
    const seg = u.pathname.split("/").filter((s) => s && s !== "docs" && !/^v?\d+(\.\d+)*$/.test(s) && !/^(en|zh|zh-cn|en-us)$/i.test(s));
    const last = seg.at(-1);
    if (!last) return null;
    return base(u, "doc", `${titleWords(last)} 文档`, { sub: host });
  },
};

// 兜底: 域名 + 路径 (去掉末尾斜杠)
const web: ExtLinkRule = {
  id: "web",
  match(u) {
    const host = u.hostname.replace(/^www\./, "");
    const p = dec(u.pathname).replace(/\/+$/, "");
    return base(u, "web", `${host}${p}`);
  },
};

/** 站点规则表 (切点 chat.link.rules 的 core): 按顺序试, 第一个给出结果的算; 插件可往前插或整个替换。 */
export const EXT_LINK_RULES: ExtLinkRule[] = [site, github, doc, web];

/** 拆一条外部链接 (只认 http / https); self 是本站域名 (host, 含端口), 用来认本站群与议题。 */
export function extLinkOf(url: string, self: readonly string[] = [], rules: readonly ExtLinkRule[] = EXT_LINK_RULES): ExtLink | null {
  const raw = url.startsWith("www.") ? `https://${url}` : url;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  for (const r of rules) {
    const hit = r.match(u, self);
    // url 留消息里的原文 (打开与复制都用它), 规范化只用来拆字段
    if (hit) return { ...hit, url: raw };
  }
  return null;
}

/** 名字后面要跟的灰字真实域名 (#1991): 作者写了链接文字 (本站群 / 议题除外), 或文档站 (短名由路径拼出), 防止文字把站点伪装掉; 其余不给。 */
export function extLinkHostHint(link: ExtLink, label?: string): string | undefined {
  if (link.kind === "site-chat" || link.kind === "site-topic") return undefined;
  return label || link.kind === "doc" ? link.host : undefined;
}

/** 胶囊里的标题: 去掉约定式前缀, 最多 EXT_LINK_TITLE_MAX 字。 */
export const extLinkTitle = (t: string): string => clip(t.trim().replace(/^(feat|fix|perf|refactor|style|research|docs|chore|test|build|ci|revert)(\([^)]*\))?!?\s*[:：]\s*/i, ""), EXT_LINK_TITLE_MAX);
