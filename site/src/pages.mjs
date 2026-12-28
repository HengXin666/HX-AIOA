// 二级页: 插件市场, 文档, 更新日志, 社区, 下载; 数据来自 .gen/content.json (构建时生成), 能力页在 features.mjs
import { ic, fn, avatar, personHref, btn, badge, chip, esc, REPO, blob } from "./layout.mjs";
import { pluginCard } from "./home.mjs";

const head = (eyebrow, title, lead) => `<div class="wrap page-head"><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p class="lead">${lead}</p></div>`;
const ext = (href, text, variant = "outline") => btn(variant, href, text, { ext: true });
const block = (id, icon, title, text, links = "") => `<div class="card" id="${id}"><span class="tile">${icon}</span><h3>${title}</h3><p>${text}</p>${links ? `<div class="cta tight">${links}</div>` : ""}</div>`;
const CLIENT = { android: "安卓", web: "Web" };
const count = (list, key) => list.reduce((m, x) => (key(x).forEach((k) => m.set(k, (m.get(k) ?? 0) + 1)), m), new Map());

// 筛选条: 单选标签 (再点一次回到全部) + 可选搜索框; 没结果时一句话 + 清除
function filterBar(target, entries, total, search = "") {
  const chips = [chip("outline", 'data-chip="" aria-pressed="true"', `全部 <b>${total}</b>`), ...entries.map(([k, n, label]) => chip("outline", `data-chip="${esc(k)}" aria-pressed="false"`, `${esc(label ?? k)} <b>${n}</b>`))].join("");
  const box = search ? `<label class="search">${ic("search")}<input type="search" placeholder="${search}" data-search aria-label="${search}"></label>` : "";
  return `<div class="filter" data-filter="${target}"><div class="chips" role="group" aria-label="筛选">${chips}</div>${box}</div>`;
}
const empty = (text) => `<div class="empty" data-empty hidden><p>${text}</p><button type="button" class="btn ghost">清除筛选</button></div>`;

export function plugins(base, c) {
  const cats = [...count(c.plugins, (p) => p.category)];
  const cards = c.plugins.map((p) => {
    const tags = [...p.category, ...p.tags].slice(0, 4).map((t) => badge("secondary", esc(t))).join("") + p.clients.map((t) => badge("outline", CLIENT[t] ?? esc(t))).join("");
    const text = `${p.name} ${p.summary} ${p.id} ${p.tags.join(" ")}`.toLowerCase();
    return `<div id="${p.id}" data-item data-tags="${esc(p.category.join(" "))}" data-text="${esc(text)}">${pluginCard(p, base, `<div class="tags">${tags}</div>`).replace(`href="${base}plugins/#${p.id}"`, `href="${REPO}/tree/main/plugins"`)}</div>`;
  }).join("");
  return `${head("插件市场", `官方源 · ${c.plugins.length} 个插件`, "清单由构建时从仓库 plugins/index.json 生成, 图标就是清单里的 icon, 与 App 里同一个。第三方源与私有源在 App 里添加。")}
<div class="wrap pb">${filterBar("plist", cats, c.plugins.length, "搜插件名, 说明或 id")}
<div id="plist"><div class="grid g3">${cards}</div>${empty("没有符合条件的插件。")}</div>
<div class="cta">${ext(blob("plugins/README.md"), "写一个插件")}</div></div>`;
}

export const docs = () => `${head("文档", "从这里开始", "文档的真源在仓库里, 这里按场景挑出最常用的几篇。")}
<div class="wrap grid g2 pb">
  ${block("start", ic("rocket"), "快速开始", "它是什么, 架构长什么样, 本地怎么跑起来和检查。", ext(blob("README.md"), "阅读 README"))}
  ${block("deploy", ic("cloud"), "自托管部署", "部署到自己的 Cloudflare 账号, 或配好 .env 用 docker compose; 所有环境变量都有文档。", ext(blob("docs/deploy/cloudflare.md"), "Cloudflare") + ext(blob("docs/deploy/docker.md"), "Docker") + ext(blob("docs/deploy/env.md"), "环境变量"))}
  ${block("plugin", ic("puzzle"), "写插件", "清单, 服务端切面, 视图插槽, 上架官方源或私有源。", ext(blob("plugins/README.md"), "插件指南") + ext(blob("docs/design/ui-kit.md"), "AIOA Kit"))}
  ${block("agent", fn("agent"), "Agent 接入", "hxaioa 命令行, 外接令牌, 网关与工作区。", ext(blob("docs/agent-guide.md"), "Agent 指南") + ext(blob("docs/client/cli.md"), "命令行"))}
</div>`;

const TYPE = { feat: "新功能", fix: "修复", perf: "性能", refactor: "重构" };
export function changelog(c) {
  if (!c.changelog.length) return `${head("更新日志", "最近合入 main 的变化", "每次合入 main 后自动重建。")}<div class="wrap pb"><p class="muted">本次构建没有拿到提交历史, 更新日志在 CI 构建时生成。</p></div>`;
  const types = Object.keys(TYPE).map((t) => [t, c.changelog.filter((x) => x.type === t).length, TYPE[t]]).filter(([, n]) => n);
  const items = c.changelog.map((x) => {
    const title = x.pr ? `<a href="${REPO}/pull/${x.pr}" target="_blank" rel="noopener">${esc(x.text)} <span class="muted">#${x.pr}</span></a>` : esc(x.text);
    return `<div class="tl" data-item data-tags="${x.type}" data-text="${esc(x.text.toLowerCase())}"><div class="d mono">${x.date} · ${badge("secondary", TYPE[x.type])}${x.scope ? ` ${badge("outline", esc(x.scope))}` : ""}</div><div>${title}</div></div>`;
  }).join("");
  return `${head("更新日志", "最近合入 main 的变化", "每次合入 main 后自动重建, 取自合入的提交标题; 版本更新说明见各 PR 的「更新说明」。")}
<div class="wrap pb">${filterBar("tlist", types, c.changelog.length)}
<div id="tlist"><div class="timeline">${items}</div>${empty("这一类最近没有更新。")}</div>
<div class="cta">${ext(`${REPO}/releases`, "发布页")}${ext(`${REPO}/pulls?q=is%3Amerged`, "全部合入的 PR")}</div></div>`;
}

export function community(c) {
  const wall = c.contributors.length
    ? c.contributors.map((p) => `<a class="card person" href="${personHref(p)}" target="_blank" rel="noopener">${avatar(p)}<div><b>${esc(p.name)}</b><span class="muted sm">${p.commits} 次提交${p.agent ? " · Agent" : p.login ? ` · @${p.login}` : ""}</span></div></a>`).join("")
    : `<p class="muted">贡献墙在 CI 构建时从提交历史生成。</p>`;
  return `${head("社区", "一起聊, 一起建", "报问题, 提想法, 写插件, 或者只是来看看 Agent 是怎么开发一个项目的。")}
<div class="wrap pb"><div class="grid g3">
  ${block("chat", ic("users"), "社区汇总", "QQ 群筹备中; 现在请到 GitHub 提 issue 或讨论, 应用内也有公开群。", ext(`${REPO}/issues`, "GitHub Issues"))}
  ${block("authors", ic("puzzle"), "插件作者", "写插件, 上架官方源, 私有源或第三方源。", ext(blob("plugins/README.md"), "插件指南"))}
  ${block("oops", ic("flame"), "翻车实录", "踩过的坑, 和因此立下的规矩: 开发规范里的每一条门禁都有来历。", ext(blob("AGENTS.md"), "开发规范"))}
  ${block("roadmap", ic("map"), "路线图", "正在做什么, 下一步做什么, 都在 issue 里。", ext(`${REPO}/issues`, "看 issue"))}
  ${block("sponsor", ic("coffee"), "赞助", "请杯咖啡, 帮忙分担一台服务器。方式待定。")}
  ${block("flow", ic("git-pull-request"), "开发流程", "这个仓库全部由 Agent 开发: issue, 分支, 验证, PR, 门禁, 独立评审, 合入。", ext(REPO, "看仓库"))}
</div></div>
<section id="wall"><div class="wrap"><div class="eyebrow">贡献墙</div><h2>每一位让 HX-AIOA 变好的人和 Agent</h2><p class="lead">按提交数排序, 每次构建从 git 历史重算: 同一个 GitHub 账号的不同署名并成一人, 用 GitHub 头像; Agent 用它的品牌标志。点头像去 GitHub。</p><div class="wall mt">${wall}</div>${c.hiddenContributors ? `<p class="muted sm mt-s">另有 ${c.hiddenContributors} 个署名没关联 GitHub 账号, 也认不出 Agent 品牌, 没有放上墙。</p>` : ""}</div></section>`;
}

export function download(c) {
  const apk = c.latestAndroid ? `最新 ${c.latestAndroid}, 从 GitHub 发布页直接下 APK。` : "从 GitHub 发布页直接下最新 APK。";
  return `${head("下载", "选一个开始", "安卓 App, Web, 或者部署一套你自己的。")}
<div class="wrap grid g3 pb">
  ${block("android", ic("smartphone"), "安卓 APK", apk, ext(`${REPO}/releases/latest`, "下载最新 APK", "default"))}
  ${block("web", ic("app-window"), "打开 Web", "Web 随服务端一起部署, 部署好后用电脑浏览器打开你自己的服务地址并登录, 不用安装; 手机浏览器打开会给安卓下载页。", ext(blob("docs/deploy/cloudflare.md"), "先部署服务端"))}
  ${block("self", ic("terminal"), "命令行与自己部署", `Cloudflare 免费额度或 docker compose。${c.latestCli ? ` 命令行最新 ${c.latestCli}。` : ""}`, ext(blob("docs/deploy/cloudflare.md"), "部署文档") + ext(blob("docs/client/cli.md"), "命令行"))}
</div>`;
}
